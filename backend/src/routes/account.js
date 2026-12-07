import { audit, query } from '../db.js';
import { AppError, ValidationError } from '../lib/errors.js';
import { clientIp, readJsonBody, SECURITY_HEADERS, sendOk } from '../lib/http.js';
import { optionalString } from '../lib/validate.js';
import { getVendorAccessToken } from '../middleware/session.js';
import {
  decodeAccountAvatar,
  loadVendorAvatarImage,
  MAX_ACCOUNT_AVATAR_BYTES,
  uploadVendorUserImage,
} from '../providers/vendor-user-image.js';
import {
  getVendorUserInfo,
  updateVendorUserEmail,
  updateVendorUserIcon,
} from '../providers/vendor-user.js';

const AVATAR_JSON_LIMIT = Math.ceil((MAX_ACCOUNT_AVATAR_BYTES * 4) / 3) + 4096;

function accountIdentity(req) {
  if (!req.auth?.user?.id) {
    throw new AppError('UNAUTHORIZED', 'Authentication required', { status: 401 });
  }
  const vendorUserId = Number(req.auth.user.vendorUserId);
  if (!Number.isInteger(vendorUserId) || vendorUserId < 1) {
    throw new AppError(
      'VENDOR_USER_NOT_LINKED',
      'This account has no linked vendor user profile',
      { status: 409 }
    );
  }
  return {
    localUserId: req.auth.user.id,
    vendorUserId,
    actorLabel: req.auth.user.userName || req.auth.user.fullName || null,
  };
}

async function saveLocalAvatar(localUserId, avatarUrl) {
  if (avatarUrl) {
    await query(
      `UPDATE users
          SET metadata = jsonb_set(
            COALESCE(metadata, '{}'::jsonb),
            '{vendor,userIcon}',
            to_jsonb($2::text),
            true
          )
        WHERE id = $1`,
      [localUserId, avatarUrl]
    );
    return;
  }
  await query(
    `UPDATE users
        SET metadata = COALESCE(metadata, '{}'::jsonb) #- '{vendor,userIcon}'
      WHERE id = $1`,
    [localUserId]
  );
}

export function registerAccountRoutes(router) {
  router.get('/api/v1/account', async (req, res) => {
    const identity = accountIdentity(req);
    const token = await getVendorAccessToken(req.auth);
    const account = await getVendorUserInfo({
      token,
      userId: identity.vendorUserId,
    });
    sendOk(res, { account });
  });

  router.put('/api/v1/account', async (req, res) => {
    const identity = accountIdentity(req);
    const body = await readJsonBody(req);
    const displayName = optionalString(body.displayName, 'displayName', { max: 200 });
    const requestedEmail = optionalString(body.email, 'email', { max: 30 });
    if (!displayName && !requestedEmail) {
      throw new ValidationError('Supply a `displayName` or an `email` to update');
    }

    const { rows } = await query('SELECT email FROM users WHERE id = $1', [identity.localUserId]);
    if (!rows[0]) throw new AppError('UNAUTHORIZED', 'Authentication required', { status: 401 });
    const currentEmail = rows[0].email || null;
    const emailChanged = Boolean(requestedEmail)
      && String(requestedEmail).toLowerCase() !== String(currentEmail || '').toLowerCase();

    let savedEmail = currentEmail;
    if (emailChanged) {
      const duplicate = await query(
        `SELECT id
           FROM users
          WHERE lower(email) = lower($1)
            AND id <> $2
          LIMIT 1`,
        [requestedEmail, identity.localUserId]
      );
      if (duplicate.rows[0]) {
        throw new AppError(
          'EMAIL_IN_USE',
          'This email address is already used by another account',
          { status: 409 }
        );
      }
      const token = await getVendorAccessToken(req.auth);
      const result = await updateVendorUserEmail({
        token,
        email: requestedEmail,
      });
      await query(
        `UPDATE users
            SET email = $1,
                updated_at = now()
          WHERE id = $2`,
        [result.email, identity.localUserId]
      );
      savedEmail = result.email;
    }

    if (displayName) {
      await query(
        `UPDATE users
            SET full_name = $1,
                updated_at = now()
          WHERE id = $2`,
        [displayName, identity.localUserId]
      );
    }

    await audit({
      action: 'account.profile.update',
      actorType: 'user',
      actorId: identity.localUserId,
      actorLabel: identity.actorLabel,
      entityType: 'user',
      entityId: identity.localUserId,
      before: {
        email: currentEmail,
        fullName: req.auth.user?.fullName || null,
      },
      after: {
        email: savedEmail,
        fullName: displayName || req.auth.user?.fullName || null,
      },
      ip: clientIp(req),
    });
    sendOk(res, {
      displayName: displayName || req.auth.user?.fullName || null,
      email: savedEmail,
    });
  });

  router.get('/api/v1/account/avatar/image', async (req, res) => {
    const avatarUrl = req.auth?.user?.avatarUrl || null;
    if (!avatarUrl) {
      res.writeHead(404, { ...SECURITY_HEADERS });
      res.end();
      return;
    }
    try {
      const token = await getVendorAccessToken(req.auth);
      const image = await loadVendorAvatarImage({ url: avatarUrl, token });
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'Content-Type': image.contentType,
        'Content-Length': String(image.bytes.length),
        'Cache-Control': 'private, max-age=300',
        'Cross-Origin-Resource-Policy': 'same-origin',
      });
      res.end(image.bytes);
    } catch (error) {
      console.warn('[account-avatar] image proxy failed:', error?.code || error?.message);
      res.writeHead(502, { ...SECURITY_HEADERS });
      res.end();
    }
  });

  router.post('/api/v1/account/avatar', async (req, res) => {
    const identity = accountIdentity(req);
    const body = await readJsonBody(req, { maxBytes: AVATAR_JSON_LIMIT });
    const image = decodeAccountAvatar({
      mimeType: body.mimeType,
      dataBase64: body.dataBase64,
    });
    const token = await getVendorAccessToken(req.auth);
    const avatarUrl = await uploadVendorUserImage({ token, image });
    await updateVendorUserIcon({
      token,
      id: identity.vendorUserId,
      userIcon: avatarUrl,
    });
    await saveLocalAvatar(identity.localUserId, avatarUrl);
    await audit({
      action: 'account.avatar.update',
      actorType: 'user',
      actorId: identity.localUserId,
      actorLabel: identity.actorLabel,
      entityType: 'user',
      entityId: identity.localUserId,
      after: {
        vendorUserId: identity.vendorUserId,
        avatarUrl,
        mimeType: image.mimeType,
        bytes: image.bytes.length,
      },
      ip: clientIp(req),
    });
    sendOk(res, { avatarUrl });
  });

  router.delete('/api/v1/account/avatar', async (req, res) => {
    const identity = accountIdentity(req);
    const token = await getVendorAccessToken(req.auth);
    await updateVendorUserIcon({
      token,
      id: identity.vendorUserId,
      userIcon: '',
    });
    await saveLocalAvatar(identity.localUserId, null);
    await audit({
      action: 'account.avatar.remove',
      actorType: 'user',
      actorId: identity.localUserId,
      actorLabel: identity.actorLabel,
      entityType: 'user',
      entityId: identity.localUserId,
      after: {
        vendorUserId: identity.vendorUserId,
        avatarUrl: null,
      },
      ip: clientIp(req),
    });
    sendOk(res, { avatarUrl: null });
  });
}
