import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.DATABASE_URL ||= 'postgresql://test:test@127.0.0.1:5432/test';

const {
  decodeAccountAvatar,
  loadVendorAvatarImage,
  MAX_ACCOUNT_AVATAR_BYTES,
  normalizeVendorAvatarUrl,
  resolveVendorAvatarUrl,
  uploadVendorUserImage,
} = await import('../src/providers/vendor-user-image.js');
const { updateVendorUserIcon } = await import('../src/providers/vendor-user.js');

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

test('vendor login avatar paths resolve to absolute URLs and empty values stay empty', () => {
  assert.equal(
    resolveVendorAvatarUrl(
      '/user/uploaded_images/avatar.png',
      'https://vendor.example.test/user/uploadUserImage'
    ),
    'https://vendor.example.test/user/uploaded_images/avatar.png'
  );
  assert.equal(
    resolveVendorAvatarUrl(
      'https://cdn.example.test/avatar.png',
      'https://vendor.example.test/user/uploadUserImage'
    ),
    'https://cdn.example.test/avatar.png'
  );
  assert.equal(resolveVendorAvatarUrl('null'), null);
  assert.equal(resolveVendorAvatarUrl(''), null);
  assert.equal(resolveVendorAvatarUrl('javascript:alert(1)'), null);
});

test('avatar image proxy returns vendor images and rejects non-image responses', async () => {
  const png = Buffer.from(ONE_PIXEL_PNG, 'base64');
  let acceptHeader = '';
  const server = http.createServer((req, res) => {
    acceptHeader = String(req.headers.accept || '');
    if (req.url === '/avatar.png') {
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': String(png.length) });
      res.end(png);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<html></html>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    const image = await loadVendorAvatarImage({
      url: `http://127.0.0.1:${address.port}/avatar.png`,
      timeoutMs: 2000,
    });
    assert.equal(image.contentType, 'image/png');
    assert.deepEqual(image.bytes, png);
    // The vendor image host rejects an Accept header without a wildcard.
    assert.match(acceptHeader, /\*\/\*/);
    await assert.rejects(
      () => loadVendorAvatarImage({
        url: `http://127.0.0.1:${address.port}/page.html`,
        timeoutMs: 2000,
      }),
      (error) => error.code === 'VENDOR_AVATAR_IMAGE_UNAVAILABLE'
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('avatar upload uses the vendor images field and encrypted-session token', async () => {
  let requestHeaders;
  let requestBody = Buffer.alloc(0);
  const server = http.createServer(async (req, res) => {
    if (req.method === 'HEAD' && req.url === '/user/uploaded_images/test-avatar.png') {
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': '68' });
      res.end();
      return;
    }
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

test('avatar upload succeeds when the returned image URL cannot be checked', async () => {
  const server = http.createServer(async (req, res) => {
    if (req.method === 'HEAD') {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end();
      return;
    }
    for await (const chunk of req) { /* drain upload body */ }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ code: 200, data: '/user/uploaded_images/test-avatar.png' }));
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
    assert.equal(
      avatarUrl,
      `http://127.0.0.1:${address.port}/user/uploaded_images/test-avatar.png`
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('account avatar routes update both vendor and local profile state', () => {
  assert.match(server, /registerAccountRoutes\(router\)/);
  assert.match(accountRoute, /router\.get\('\/api\/v1\/account\/avatar\/image'/);
  assert.match(accountRoute, /router\.post\('\/api\/v1\/account\/avatar'/);
  assert.match(accountRoute, /router\.delete\('\/api\/v1\/account\/avatar'/);
  assert.match(accountRoute, /uploadVendorUserImage\(\{ token, image \}\)/);
  assert.match(accountRoute, /updateVendorUserIcon\(/);
  assert.doesNotMatch(accountRoute, /loadCollectorCredentials/);
  assert.doesNotMatch(accountRoute, /refreshCollectorCredentials/);
  assert.match(accountRoute, /'\{vendor,userIcon\}'/);
  assert.match(accountRoute, /action: 'account\.avatar\.update'/);
  assert.match(accountRoute, /action: 'account\.avatar\.remove'/);
});

test('avatar URL updates use the dedicated updateIcon endpoint', async () => {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    requests.push({ url:req.url, token:req.headers.token, body });
    res.writeHead(200, { 'Content-Type':'application/json' });
    res.end(JSON.stringify(
      requests.length === 1
        ? { code:200, msg:'ok', data:null }
        : { code:4003, msg:'update failed', data:null }
    ));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    const updateUrl = `http://127.0.0.1:${address.port}/user/updateIcon`;
    const avatarUrl = 'https://vendor.example.test/user/uploaded_images/avatar.webp';
    const result = await updateVendorUserIcon({
      token:'child-user-token',
      id:71,
      userIcon:avatarUrl,
      updateUrl,
    });
    assert.deepEqual(result, {
      id:71,
      userIcon:avatarUrl,
      message:'ok',
    });
    assert.deepEqual(requests[0], {
      url:'/user/updateIcon',
      token:'child-user-token',
      body:{ id:71, userIcon:avatarUrl },
    });

    await assert.rejects(
      updateVendorUserIcon({
        token:'child-user-token',
        id:71,
        userIcon:avatarUrl,
        updateUrl,
      }),
      (error) => error.code === 'VENDOR_USER_ICON_UPDATE_FAILED' && error.status === 404
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
