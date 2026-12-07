import { audit, query } from '../db.js';
import { AppError } from '../lib/errors.js';
import { clientIp, readJsonBody, sendOk } from '../lib/http.js';
import { getVendorAccessToken } from '../middleware/session.js';
import {
  decodeAccountAvatar,
  MAX_ACCOUNT_AVATAR_BYTES,
  uploadVendorUserImage,
} from '../providers/vendor-user-image.js';
import { updateVendorUserIcon } from '../providers/vendor-user.js';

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
