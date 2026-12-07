import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.DATABASE_URL ||= 'postgresql://test:test@127.0.0.1:5432/test';

const {
  decodeAccountAvatar,
  MAX_ACCOUNT_AVATAR_BYTES,
  normalizeVendorAvatarUrl,
  uploadVendorUserImage,
} = await import('../src/providers/vendor-user-image.js');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const accountRoute = fs.readFileSync(path.join(root, 'src/routes/account.js'), 'utf8');
const server = fs.readFileSync(path.join(root, 'src/server.js'), 'utf8');

const ONE_PIXEL_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

test('account avatar validation accepts a real PNG signature', () => {
  assert.equal(MAX_ACCOUNT_AVATAR_BYTES, 10 * 1024 * 1024);
  const image = decodeAccountAvatar({
    mimeType: 'image/png',
    dataBase64: ONE_PIXEL_PNG,
  });
  assert.equal(image.mimeType, 'image/png');
  assert.equal(image.fileName, 'avatar.png');
  assert.ok(image.bytes.length > 0);
});

test('account avatar validation rejects mismatched content and unsupported types', () => {
  assert.throws(() => decodeAccountAvatar({
    mimeType: 'image/jpeg',
    dataBase64: ONE_PIXEL_PNG,
  }), /does not match/);
  assert.throws(() => decodeAccountAvatar({
    mimeType: 'image/svg+xml',
    dataBase64: ONE_PIXEL_PNG,
  }), /PNG, JPEG, WebP or GIF/);
});

test('vendor avatar URLs resolve safely against the upload service origin', () => {
  assert.equal(
    normalizeVendorAvatarUrl(
      '/user/uploaded_images/avatar.png',
      'https://vendor.example.test/user/uploadUserImage'
    ),
    'https://vendor.example.test/user/uploaded_images/avatar.png'
  );
  assert.throws(() => normalizeVendorAvatarUrl(
    'javascript:alert(1)',
    'https://vendor.example.test/user/uploadUserImage'
  ), /unsafe image URL/);
});

test('avatar upload uses the vendor images field and encrypted-session token', async () => {
  let requestHeaders;
  let requestBody = Buffer.alloc(0);
  const server = http.createServer(async (req, res) => {
    requestHeaders = req.headers;
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requestBody = Buffer.concat(chunks);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      code: 200,
      data: '/user/uploaded_images/test-avatar.png',
    }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    const avatarUrl = await uploadVendorUserImage({
      token: 'vendor-test-token',
      image: decodeAccountAvatar({
        mimeType: 'image/png',
        dataBase64: ONE_PIXEL_PNG,
      }),
      uploadUrl: `http://127.0.0.1:${address.port}/user/uploadUserImage`,
      timeoutMs: 2000,
    });
    assert.equal(avatarUrl, `http://127.0.0.1:${address.port}/user/uploaded_images/test-avatar.png`);
    assert.equal(requestHeaders.token, 'vendor-test-token');
    assert.match(requestHeaders['content-type'], /^multipart\/form-data; boundary=/);
    assert.match(requestBody.toString('latin1'), /name="images"; filename="avatar.png"/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('account avatar routes update both vendor and local profile state', () => {
  assert.match(server, /registerAccountRoutes\(router\)/);
  assert.match(accountRoute, /router\.post\('\/api\/v1\/account\/avatar'/);
  assert.match(accountRoute, /router\.delete\('\/api\/v1\/account\/avatar'/);
  assert.match(accountRoute, /uploadVendorUserImage\(\{ token, image \}\)/);
  assert.match(accountRoute, /updateVendorUser\(/);
  assert.match(accountRoute, /loadCollectorCredentials\(\{\s+vendorUserId: identity\.vendorParentId/s);
  assert.match(accountRoute, /refreshCollectorCredentials\(/);
  assert.match(accountRoute, /VENDOR_PARENT_SESSION_UNAVAILABLE/);
  assert.match(accountRoute, /'\{vendor,userIcon\}'/);
  assert.match(accountRoute, /action: 'account\.avatar\.update'/);
  assert.match(accountRoute, /action: 'account\.avatar\.remove'/);
});
