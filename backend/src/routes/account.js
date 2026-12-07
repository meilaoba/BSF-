import { audit, query } from '../db.js';
import { AppError } from '../lib/errors.js';
import { clientIp, readJsonBody, sendOk } from '../lib/http.js';
import { getVendorAccessToken } from '../middleware/session.js';
import {
  decodeAccountAvatar,
  MAX_ACCOUNT_AVATAR_BYTES,
  uploadVendorUserImage,
} from '../providers/vendor-user-image.js';
import { updateVendorUser } from '../providers/vendor-user.js';
import {
  loadCollectorCredentials,
  refreshCollectorCredentials,
} from '../services/vendor-collector.js';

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
    vendorParentId: req.auth.user.vendorParentId
      ? String(req.auth.user.vendorParentId)
      : null,
    role: req.auth.user.role,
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

async function avatarVendorCredentials(req, identity) {
  if (identity.role !== 'user') {
    return {
      token: await getVendorAccessToken(req.auth),
      collector: null,
      vendorAccountId: identity.vendorUserId,
    };
  }

  if (!identity.vendorParentId) {
    throw new AppError(
      'VENDOR_PARENT_IDENTITY_MISSING',
      'This user is missing its parent vendor account',
      { status: 409 }
    );
  }
  const collector = await loadCollectorCredentials({
    vendorUserId: identity.vendorParentId,
  });
  if (!collector?.accessToken || !collector?.refreshToken) {
    throw new AppError(
      'VENDOR_PARENT_SESSION_UNAVAILABLE',
      'The parent vendor session is unavailable. Please contact an administrator.',
      { status: 409 }
    );
  }
  return {
    token: collector.accessToken,
    collector,
    vendorAccountId: collector.vendorUserId,
  };
}

async function withAvatarVendorToken(credentials, operation) {
  try {
    return await operation(credentials.token);
  } catch (error) {
    if (error?.code !== 'VENDOR_SESSION_EXPIRED' || !credentials.collector?.refreshToken) {
      throw error;
    }
    const token = await refreshCollectorCredentials(
      credentials.collector,
      credentials.token
    );
    credentials.token = token;
    return operation(token);
  }
}

export function registerAccountRoutes(router) {
  router.post('/api/v1/account/avatar', async (req, res) => {
    const identity = accountIdentity(req);
    const body = await readJsonBody(req, { maxBytes: AVATAR_JSON_LIMIT });
    const image = decodeAccountAvatar({
      mimeType: body.mimeType,
      dataBase64: body.dataBase64,
    });
    const credentials = await avatarVendorCredentials(req, identity);
    const avatarUrl = await withAvatarVendorToken(credentials, async (token) => {
      const uploadedUrl = await uploadVendorUserImage({ token, image });
      await updateVendorUser({
        token,
        id: identity.vendorUserId,
        userIcon: uploadedUrl,
      });
      return uploadedUrl;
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
        credentialVendorUserId: credentials.vendorAccountId,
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
    const credentials = await avatarVendorCredentials(req, identity);
    await withAvatarVendorToken(credentials, async (token) => {
      await updateVendorUser({
        token,
        id: identity.vendorUserId,
        userIcon: '',
      });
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
        credentialVendorUserId: credentials.vendorAccountId,
        avatarUrl: null,
      },
      ip: clientIp(req),
    });
    sendOk(res, { avatarUrl: null });
  });
}
