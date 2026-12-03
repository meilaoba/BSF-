import { config } from '../config.js';
import { audit, query } from '../db.js';
import { AppError, ForbiddenError, ValidationError } from '../lib/errors.js';
import {
  clientIp,
  isHttpsRequest,
  isOriginAllowed,
  readJsonBody,
  sendJson,
  sendOk,
} from '../lib/http.js';
import { requireString } from '../lib/validate.js';
import { loginWithVendor, refreshVendorToken } from '../providers/vendor-auth.js';
import { changeVendorUserPassword } from '../providers/vendor-user.js';
import {
  authCookies,
  clearAuthCookies,
  createSession,
  getVendorTokenPair,
  parseCookies,
  replaceVendorTokens,
  revokeCurrentSession,
} from '../middleware/session.js';

const loginState = new Map();

function rateKey(scope, value) {
  return `${scope}:${value}`;
}

function nowMs() {
  return Date.now();
}

function currentEntry(key, windowMs) {
  const current = loginState.get(key);
  if (!current) return null;
  if (current.blockedUntil > nowMs()) return current;
  if (current.firstAt + windowMs <= nowMs()) {
    loginState.delete(key);
    return null;
  }
  return current;
}

function secondsUntil(entry) {
  return Math.max(1, Math.ceil((entry.blockedUntil - nowMs()) / 1000));
}

function checkLoginRate(ip, userName) {
  const windowMs = config.auth.loginWindowSeconds * 1000;
  const account = currentEntry(rateKey('account', `${ip}:${userName.toLowerCase()}`), windowMs);
  if (account?.blockedUntil > nowMs()) {
    throw new AppError('LOGIN_RATE_LIMITED', 'Too many sign-in attempts. Try again later.', {
      status: 429,
      details: { retryAfterSeconds: secondsUntil(account) },
    });
  }

  const source = currentEntry(rateKey('ip', ip), windowMs);
  if (source?.blockedUntil > nowMs()) {
    throw new AppError('LOGIN_RATE_LIMITED', 'Too many sign-in attempts. Try again later.', {
      status: 429,
      details: { retryAfterSeconds: secondsUntil(source) },
    });
  }
}

function recordLoginFailure(ip, userName) {
  const windowMs = config.auth.loginWindowSeconds * 1000;
  const accountKey = rateKey('account', `${ip}:${userName.toLowerCase()}`);
  const ipKey = rateKey('ip', ip);
  const timestamp = nowMs();

  const account = currentEntry(accountKey, windowMs) || { count: 0, firstAt: timestamp, blockedUntil: 0 };
  account.count += 1;
  if (account.count >= config.auth.loginMaxAttempts) {
    account.blockedUntil = timestamp + config.auth.loginLockSeconds * 1000;
  }
  loginState.set(accountKey, account);

  const source = currentEntry(ipKey, windowMs) || { count: 0, firstAt: timestamp, blockedUntil: 0 };
  source.count += 1;
  if (source.count >= config.auth.ipMaxAttempts) {
    source.blockedUntil = timestamp + config.auth.loginLockSeconds * 1000;
  }
  loginState.set(ipKey, source);

  return account.count === config.auth.loginMaxAttempts || source.count === config.auth.ipMaxAttempts;
}

function clearLoginFailures(ip, userName) {
  loginState.delete(rateKey('account', `${ip}:${userName.toLowerCase()}`));
}

function pruneLoginState() {
  if (loginState.size < 5000) return;
  const timestamp = nowMs();
  for (const [key, entry] of loginState) {
    if (entry.blockedUntil <= timestamp && entry.firstAt + config.auth.loginWindowSeconds * 1000 <= timestamp) {
      loginState.delete(key);
    }
  }
  // Defensive bound for memory usage under distributed low-rate abuse.
  while (loginState.size > 10000) {
    loginState.delete(loginState.keys().next().value);
  }
}

function assertTrustedOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return;
  if (config.env !== 'production' && config.corsAllowedOrigins.includes('*')) return;
  if (isOriginAllowed(origin, config.corsAllowedOrigins, {
    allowLocalhost: config.env !== 'production',
  })) return;
  throw new ForbiddenError('Untrusted request origin');
}

async function findExistingUser(vendorUserId) {
  const { rows } = await query('SELECT * FROM users WHERE vendor_user_id = $1 LIMIT 1', [vendorUserId]);
  return rows[0] || null;
}

async function findPendingVendorUser(vendorUserName) {
  const { rows } = await query(
    `SELECT * FROM users
      WHERE vendor_user_id IS NULL
        AND lower(vendor_username) = lower($1)
      ORDER BY created_at ASC
      LIMIT 1`,
    [vendorUserName]
  );
  return rows[0] || null;
}

async function machineIdsForUser(user) {
  const { rows } = await query(
    `SELECT machine_id::text
       FROM user_machines
      WHERE user_id = $1
      ORDER BY created_at, machine_id`,
    [user.id]
  );
  const machineIds = rows.map((row) => row.machine_id);
  if (user.machine_id && !machineIds.includes(String(user.machine_id))) {
    machineIds.unshift(String(user.machine_id));
  }
  return machineIds;
}

async function resolveVendorLoginName(identifier) {
  const value = String(identifier || '').trim();
  if (!value.includes('@')) return value;
  const { rows } = await query(
    `SELECT vendor_username
       FROM users
      WHERE lower(email) = lower($1)
        AND vendor_username IS NOT NULL
        AND status = 'active'
      LIMIT 1`,
    [value]
  );
  return rows[0]?.vendor_username || value;
}

async function resolveUniqueContact(kind, value, existingUserId) {
  if (!value) return null;
  const column = kind === 'email' ? 'lower(email)' : 'phone';
  const { rows } = await query(
    `SELECT id FROM users WHERE ${column} = $1 AND ($2::uuid IS NULL OR id <> $2::uuid) LIMIT 1`,
    [kind === 'email' ? String(value).toLowerCase() : String(value), existingUserId]
  );
  return rows[0] ? null : String(value).slice(0, kind === 'email' ? 254 : 40);
}

async function upsertVendorUser(vendorUser) {
  const existing = await findExistingUser(vendorUser.id)
    || await findPendingVendorUser(vendorUser.userName);
  if (existing?.status === 'disabled') {
    throw new AppError('ACCOUNT_DISABLED', 'This account has been disabled', { status: 403 });
  }
  if (vendorUser.userState !== null && vendorUser.userState !== 1) {
    throw new AppError('ACCOUNT_DISABLED', 'This account is not active', { status: 403 });
  }

  const email = await resolveUniqueContact('email', vendorUser.email, existing?.id || null);
  const phone = await resolveUniqueContact('phone', vendorUser.mobile, existing?.id || null);
  const vendorMetadata = {
    vendor: {
      id: vendorUser.id,
      type: vendorUser.type,
      parentId: vendorUser.parentId,
      parentName: vendorUser.parentName,
      userState: vendorUser.userState,
      userIcon: vendorUser.userIcon,
      createTime: vendorUser.createTime,
    },
  };

  const params = [
    vendorUser.id,
    vendorUser.type,
    vendorUser.userName,
    email,
    phone,
    vendorUser.userName,
    vendorUser.role,
    JSON.stringify(vendorMetadata),
  ];
  const { rows } = existing
    ? await query(
      `UPDATE users
          SET vendor_user_id = $1,
              vendor_type = $2,
              vendor_username = $3,
              email = COALESCE($4, email),
              phone = COALESCE($5, phone),
              full_name = COALESCE($6, full_name),
              role = $7,
              status = 'active',
              last_login_at = now(),
              metadata = COALESCE(metadata, '{}'::jsonb) || $8::jsonb
        WHERE id = $9
        RETURNING *`,
      [...params, existing.id]
    )
    : await query(
      `INSERT INTO users
         (vendor_user_id, vendor_type, vendor_username, email, phone, full_name, role,
          status, last_login_at, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'active',now(),$8)
       RETURNING *`,
      params
    );
  return rows[0];
}

export function registerAuthRoutes(router) {
  router.post('/api/v1/auth/login', async (req, res) => {
    assertTrustedOrigin(req);

    if (!config.auth.enabled) {
      throw new AppError('AUTH_NOT_CONFIGURED', 'Authentication is not configured', { status: 503 });
    }
    if (config.auth.cookieSecure && !isHttpsRequest(req)) {
      throw new AppError('HTTPS_REQUIRED', 'Secure sign-in requires HTTPS', { status: 503 });
    }

    const body = await readJsonBody(req);
    const loginIdentifier = requireString(body.userName ?? body.email, 'userName', { max: 200 });
    const password = body.password ?? body.userPass;
    if (typeof password !== 'string' || password.length === 0 || password.length > 256) {
      throw new ValidationError('`password` is required and must be at most 256 characters');
    }
    const ip = clientIp(req);

    pruneLoginState();
    checkLoginRate(ip, loginIdentifier);

    let vendorResult;
    try {
      const vendorUserName = await resolveVendorLoginName(loginIdentifier);
      vendorResult = await loginWithVendor(vendorUserName, password);
    } catch (err) {
      const isCredentialFailure = err?.code === 'INVALID_CREDENTIALS';
      const blocked = isCredentialFailure ? recordLoginFailure(ip, loginIdentifier) : false;
      await audit({
        actorType: 'system',
        actorLabel: loginIdentifier.slice(0, 120),
        action: blocked ? 'auth.login.locked' : 'auth.login.failed',
        entityType: 'auth',
        metadata: { code: err?.code || 'AUTH_FAILED', severity: blocked ? 'critical' : 'warning' },
        ip,
        userAgent: String(req.headers['user-agent'] || '').slice(0, 500),
      });
      if (blocked) console.warn(`[security] login lockout triggered for source ${ip}`);
      throw err;
    }

    const user = await upsertVendorUser(vendorResult.vendorUser);
    const session = await createSession({
      user,
      vendorTokens: { token: vendorResult.token, refreshToken: vendorResult.refreshToken },
      req,
    });
    const machineIds = await machineIdsForUser(user);
    clearLoginFailures(ip, loginIdentifier);

    await audit({
      actorType: 'user',
      actorId: user.id,
      actorLabel: vendorResult.vendorUser.userName,
      action: 'auth.login.success',
      entityType: 'session',
      entityId: session.sessionId,
      metadata: { role: user.role, vendorType: vendorResult.vendorUser.type },
      ip,
      userAgent: String(req.headers['user-agent'] || '').slice(0, 500),
    });

    res.setHeader('Set-Cookie', authCookies(session.sessionToken, session.csrfToken));
    sendJson(res, 200, {
      ok: true,
      data: {
        user: {
          id: user.id,
          userName: vendorResult.vendorUser.userName,
          fullName: vendorResult.vendorUser.userName,
          email: user.email,
          phone: user.phone,
          role: user.role,
          clientId: user.client_id,
          machineId: machineIds[0] || user.machine_id || null,
          machineIds,
          avatarUrl: vendorResult.vendorUser.userIcon,
          vendorType: vendorResult.vendorUser.type,
          vendorParentId: vendorResult.vendorUser.parentId,
        },
        sessionExpiresAt: session.expiresAt,
      },
    });
  });

  router.get('/api/v1/auth/me', async (req, res) => {
    if (!req.auth) throw new AppError('UNAUTHORIZED', 'Authentication required', { status: 401 });
    const cookies = parseCookies(req);
    sendOk(res, {
      user: req.auth.user,
      csrfToken: cookies[config.auth.csrfCookieName] || null,
      sessionExpiresAt: req.auth.expiresAt,
    });
  });

  router.post('/api/v1/auth/logout', async (req, res) => {
    await revokeCurrentSession(req);
    await audit({
      actorType: req.auth?.user ? 'user' : 'system',
      actorId: req.auth?.user?.id || null,
      actorLabel: req.auth?.user?.userName || null,
      action: 'auth.logout',
      entityType: 'session',
      entityId: req.auth?.sessionId || null,
      ip: clientIp(req),
      userAgent: String(req.headers['user-agent'] || '').slice(0, 500),
    });
    res.setHeader('Set-Cookie', clearAuthCookies());
    sendOk(res, { loggedOut: true });
  });

  router.post('/api/v1/auth/change-password', async (req, res) => {
    if (!req.auth) throw new AppError('UNAUTHORIZED', 'Authentication required', { status: 401 });
    const sessionVendorUserId = Number(req.auth.user?.vendorUserId);
    if (!Number.isInteger(sessionVendorUserId) || sessionVendorUserId < 1) {
      throw new AppError('VENDOR_USER_NOT_LINKED', 'This account has no linked vendor identity', {
        status: 409,
      });
    }
    const body = await readJsonBody(req);
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    if (!currentPassword || currentPassword.length > 256) {
      throw new ValidationError('The current password is required and must be at most 256 characters');
    }
    if (newPassword.length < 8 || newPassword.length > 256) {
      throw new ValidationError('The new password must be between 8 and 256 characters');
    }
    if (currentPassword === newPassword) {
      throw new ValidationError('The new password must be different from the current password');
    }
    let vendorAuth;
    try {
      vendorAuth = await loginWithVendor(req.auth.user.userName, currentPassword);
    } catch (error) {
      if (error?.code === 'INVALID_CREDENTIALS') {
        throw new AppError('VENDOR_PASSWORD_INVALID', 'The current password is incorrect', {
          status: 400,
        });
      }
      throw error;
    }
    const authenticatedVendorUserId = Number(vendorAuth.vendorUser?.id);
    if (!Number.isInteger(authenticatedVendorUserId)
      || authenticatedVendorUserId !== sessionVendorUserId) {
      throw new AppError(
        'VENDOR_USER_IDENTITY_MISMATCH',
        'The vendor account identity does not match the active session',
        { status: 409 }
      );
    }
    const result = await changeVendorUserPassword({
      token: vendorAuth.token,
      id: authenticatedVendorUserId,
      currentPassword,
      newPassword,
    });
    await audit({
      actorType: 'user',
      actorId: req.auth.user.id,
      actorLabel: req.auth.user.userName,
      action: 'auth.password.change',
      entityType: 'user',
      entityId: req.auth.user.id,
      metadata: { vendorUserId: sessionVendorUserId },
      ip: clientIp(req),
      userAgent: String(req.headers['user-agent'] || '').slice(0, 500),
    });
    sendOk(res, { updated: true, message: result.message });
  });

  router.post('/api/v1/auth/refresh', async (req, res) => {
    if (!req.auth) throw new AppError('UNAUTHORIZED', 'Authentication required', { status: 401 });
    const existing = await getVendorTokenPair(req.auth);
    const refreshed = await refreshVendorToken(existing.accessToken, existing.refreshToken);
    await replaceVendorTokens(req.auth, {
      accessToken: refreshed.token,
      refreshToken: refreshed.refreshToken,
    });
    await audit({
      actorType: 'user',
      actorId: req.auth.user.id,
      actorLabel: req.auth.user.userName,
      action: 'auth.refresh.success',
      entityType: 'session',
      entityId: req.auth.sessionId,
      metadata: { refreshTokenRotated: refreshed.refreshToken !== existing.refreshToken },
      ip: clientIp(req),
      userAgent: String(req.headers['user-agent'] || '').slice(0, 500),
    });
    sendOk(res, {
      user: req.auth.user,
      sessionExpiresAt: req.auth.expiresAt,
      refreshed: true,
    });
  });
}
