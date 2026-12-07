import { config } from '../config.js';
import { AppError, ProviderError, ValidationError } from '../lib/errors.js';

export const MAX_ACCOUNT_AVATAR_BYTES = 10 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 256 * 1024;
const IMAGE_TYPES = new Map([
  ['image/png', { extension: 'png', matches: (bytes) => (
    bytes.length >= 8
    && bytes[0] === 0x89
    && bytes[1] === 0x50
    && bytes[2] === 0x4e
    && bytes[3] === 0x47
    && bytes[4] === 0x0d
    && bytes[5] === 0x0a
    && bytes[6] === 0x1a
    && bytes[7] === 0x0a
  ) }],
  ['image/jpeg', { extension: 'jpg', matches: (bytes) => (
    bytes.length >= 3
    && bytes[0] === 0xff
    && bytes[1] === 0xd8
    && bytes[2] === 0xff
  ) }],
  ['image/gif', { extension: 'gif', matches: (bytes) => (
    bytes.length >= 6
    && ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('ascii'))
  ) }],
  ['image/webp', { extension: 'webp', matches: (bytes) => (
    bytes.length >= 12
    && bytes.subarray(0, 4).toString('ascii') === 'RIFF'
    && bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  ) }],
]);

function avatarUploadUrl(value) {
  let url;
  try {
    url = new URL(value || config.auth.vendor.userImageUploadUrl);
  } catch {
    throw new ProviderError(
      'VENDOR_AVATAR_UPLOAD_CONFIGURATION_ERROR',
      'Vendor avatar upload URL is invalid',
      { status: 503 }
    );
  }
  if (!['http:', 'https:'].includes(url.protocol)
    || url.username
    || url.password
    || url.hash
    || (config.env === 'production' && url.protocol !== 'https:')) {
    throw new ProviderError(
      'VENDOR_AVATAR_UPLOAD_CONFIGURATION_ERROR',
      'Vendor avatar upload URL is not allowed',
      { status: 503 }
    );
  }
  return url;
}

function base64Payload(value) {
  const text = String(value || '').trim();
  const marker = text.startsWith('data:') ? text.indexOf(',') : -1;
  const raw = marker >= 0 ? text.slice(marker + 1) : text;
  if (!raw || !/^[A-Za-z0-9+/]*={0,2}$/.test(raw) || raw.length % 4 !== 0) {
    throw new ValidationError('Avatar image data is invalid', { field: 'dataBase64' });
  }
  return raw;
}

export function decodeAccountAvatar({ mimeType, dataBase64 } = {}) {
  const normalizedMime = String(mimeType || '').trim().toLowerCase();
  const imageType = IMAGE_TYPES.get(normalizedMime);
  if (!imageType) {
    throw new ValidationError('Avatar must be a PNG, JPEG, WebP or GIF image', {
      field: 'mimeType',
    });
  }

  const bytes = Buffer.from(base64Payload(dataBase64), 'base64');
  if (!bytes.length) {
    throw new ValidationError('Avatar image is empty', { field: 'dataBase64' });
  }
  if (bytes.length > MAX_ACCOUNT_AVATAR_BYTES) {
    throw new ValidationError('Avatar image must be 10 MB or smaller', {
      field: 'dataBase64',
    });
  }
  if (!imageType.matches(bytes)) {
    throw new ValidationError('Avatar image content does not match its file type', {
      field: 'dataBase64',
    });
  }
  return {
    bytes,
    mimeType: normalizedMime,
    fileName: `avatar.${imageType.extension}`,
  };
}

export function resolveVendorAvatarUrl(value, uploadUrl) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw || raw === 'null' || raw === 'undefined') return null;
  try {
    const origin = new URL(uploadUrl || config.auth.vendor.userImageUploadUrl).origin;
    const url = new URL(raw, origin);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

const MAX_AVATAR_DISPLAY_BYTES = 5 * 1024 * 1024;

export async function loadVendorAvatarImage({ url, token, timeoutMs = 10000 } = {}) {
  let endpoint;
  try {
    endpoint = new URL(String(url || ''));
  } catch {
    throw new ProviderError('VENDOR_AVATAR_IMAGE_INVALID', 'Avatar image URL is invalid', { status: 404 });
  }
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password) {
    throw new ProviderError('VENDOR_AVATAR_IMAGE_INVALID', 'Avatar image URL is not allowed', { status: 404 });
  }

  const headers = { Accept: 'image/*,*/*;q=0.8' };
  const vendorOrigin = new URL(config.auth.vendor.userImageUploadUrl).origin;
  if (token && endpoint.origin === vendorOrigin) headers.token = token;

  let response;
  try {
    response = await fetch(endpoint, {
      redirect: 'error',
      headers,
      signal: AbortSignal.timeout(Math.max(1000, Math.min(Number(timeoutMs) || 10000, 30000))),
    });
  } catch {
    throw new ProviderError(
      'VENDOR_AVATAR_IMAGE_UNAVAILABLE',
      'Avatar image could not be loaded',
      { status: 502 }
    );
  }
  const contentType = String(response.headers.get('content-type') || '').toLowerCase();
  if (!response.ok || !contentType.startsWith('image/')) {
    throw new ProviderError(
      'VENDOR_AVATAR_IMAGE_UNAVAILABLE',
      'Avatar image could not be loaded',
      { status: 502 }
    );
  }
  const declaredLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_AVATAR_DISPLAY_BYTES) {
    throw new ProviderError('VENDOR_AVATAR_IMAGE_TOO_LARGE', 'Avatar image is too large', { status: 502 });
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > MAX_AVATAR_DISPLAY_BYTES) {
    throw new ProviderError('VENDOR_AVATAR_IMAGE_TOO_LARGE', 'Avatar image is too large', { status: 502 });
  }
  return { bytes, contentType };
}

export function normalizeVendorAvatarUrl(value, uploadUrl) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) {
    throw new ProviderError(
      'VENDOR_AVATAR_UPLOAD_INVALID_RESPONSE',
      'Vendor avatar upload response is missing the image URL',
      { status: 502 }
    );
  }

  let url;
  try {
    const base = new URL(avatarUploadUrl(uploadUrl).origin);
    url = new URL(raw, base);
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    throw new ProviderError(
      'VENDOR_AVATAR_UPLOAD_INVALID_RESPONSE',
      'Vendor avatar upload returned an invalid image URL',
      { status: 502 }
    );
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new ProviderError(
      'VENDOR_AVATAR_UPLOAD_INVALID_RESPONSE',
      'Vendor avatar upload returned an unsafe image URL',
      { status: 502 }
    );
  }
  return url.href;
}

const AVATAR_READABILITY_TIMEOUT_MS = 5000;

async function warnIfAvatarUrlUnreadable(avatarUrl) {
  let response;
  try {
    response = await fetch(avatarUrl, {
      method: 'HEAD',
      redirect: 'error',
      headers: { Accept: 'image/*,*/*;q=0.8' },
      signal: AbortSignal.timeout(AVATAR_READABILITY_TIMEOUT_MS),
    });
  } catch (error) {
    // The browser loads this URL, not the server. A slow or unreachable probe
    // must not hold the upload open or fail an otherwise successful update.
    console.warn(
      '[vendor-avatar] uploaded avatar URL could not be verified:',
      error?.name || error?.message
    );
    return;
  }
  const contentType = String(response.headers.get('content-type') || '').toLowerCase();
  if (!response.ok || !contentType.startsWith('image/')) {
    console.warn(
      `[vendor-avatar] uploaded avatar URL is not directly readable (HTTP ${response.status}, ${contentType || 'no content-type'})`
    );
  }
}

export async function uploadVendorUserImage({
  token,
  image,
  uploadUrl,
  timeoutMs = config.auth.vendor.avatarTimeoutMs,
} = {}) {
  const accessToken = typeof token === 'string' ? token.trim() : '';
  if (!accessToken) {
    throw new ValidationError('A vendor access token is required');
  }
  if (!image?.bytes?.length || !image?.mimeType || !image?.fileName) {
    throw new ValidationError('A validated avatar image is required');
  }

  const endpoint = avatarUploadUrl(uploadUrl);
  const form = new FormData();
  form.append(
    'images',
    new Blob([image.bytes], { type: image.mimeType }),
    image.fileName
  );

  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: {
        Accept: 'application/json',
        token: accessToken,
      },
      body: form,
      signal: AbortSignal.timeout(Math.max(1000, Math.min(Number(timeoutMs) || 90000, 120000))),
    });
  } catch (error) {
    const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    throw new ProviderError(
      timedOut ? 'VENDOR_AVATAR_UPLOAD_TIMEOUT' : 'VENDOR_AVATAR_UPLOAD_UNAVAILABLE',
      timedOut
        ? 'Vendor avatar upload timed out'
        : 'Vendor avatar upload service is unavailable',
      { status: timedOut ? 504 : 503, retryable: true }
    );
  }

  const text = await response.text();
  if (text.length > MAX_RESPONSE_BYTES) {
    throw new ProviderError(
      'VENDOR_AVATAR_UPLOAD_INVALID_RESPONSE',
      'Vendor avatar upload response was too large',
      { status: 502 }
    );
  }
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    throw new ProviderError(
      'VENDOR_AVATAR_UPLOAD_INVALID_RESPONSE',
      'Vendor avatar upload returned invalid JSON',
      { status: 502 }
    );
  }

  if (response.status === 401 || response.status === 403 || [401, 403, 2002].includes(Number(body?.code))) {
    throw new AppError('VENDOR_SESSION_EXPIRED', 'Vendor session has expired. Please sign in again.', {
      status: 401,
    });
  }
  if (!response.ok || Number(body?.code) !== 200) {
    throw new ProviderError(
      'VENDOR_AVATAR_UPLOAD_REJECTED',
      body?.msg || body?.message || 'Vendor avatar upload was rejected',
      { status: 502 }
    );
  }

  const rawUrl = typeof body?.data === 'string'
    ? body.data
    : body?.data?.url || body?.data?.userIcon || null;
  const avatarUrl = normalizeVendorAvatarUrl(rawUrl, endpoint.toString());
  await warnIfAvatarUrlUnreadable(avatarUrl);
  return avatarUrl;
}
