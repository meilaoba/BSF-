import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ||= 'postgresql://test:test@127.0.0.1:5432/test';
process.env.NODE_ENV = 'development';
process.env.VENDOR_AUTH_ENABLED = 'false';
process.env.AUTH_REQUIRED = 'false';
process.env.AUTH_COOKIE_SECURE = 'false';

const { sha256Hex } = await import('../src/lib/crypto.js');
const { config } = await import('../src/config.js');
const { clientIp, isHttpsRequest } = await import('../src/lib/http.js');
const { applyDataScope, authCookies, authorizeApiPath, enforceCsrf, parseCookies, publicUser } = await import('../src/middleware/session.js');

test('session and CSRF cookies are HttpOnly/SameSite protected', () => {
  const cookies = authCookies('session-token', 'csrf-token', 600);
  assert.match(cookies[0], /HttpOnly/);
  assert.match(cookies[0], /SameSite=Strict/);
  assert.doesNotMatch(cookies[1], /HttpOnly/);
  assert.equal(config.auth.sessionTtlSeconds, 8 * 24 * 60 * 60);
});

test('cookie parsing and CSRF validation reject a mismatched token', () => {
  const req = { headers: { cookie: 'bsf_csrf=expected' } };
  assert.equal(parseCookies(req).bsf_csrf, 'expected');
  assert.throws(
    () => enforceCsrf({ headers: { 'x-csrf-token': 'wrong' } }, { csrfHash: sha256Hex('expected') }),
    (err) => err.code === 'FORBIDDEN'
  );
  assert.doesNotThrow(
    () => enforceCsrf({ headers: { 'x-csrf-token': 'expected' } }, { csrfHash: sha256Hex('expected') })
  );
});

test('public user payload does not expose vendor tokens', () => {
  const user = publicUser({
    id: 'bf99f7e7-17f7-4f0a-98f5-0f386ee68d16',
    vendor_username: 'admin',
    full_name: 'admin',
    email: null,
    phone: null,
    role: 'master_admin',
    client_id: null,
    machine_id: null,
    vendor_type: 1,
    metadata: { vendor: { userIcon: 'https://example.test/avatar.png', parentId: null } }
  });
  assert.equal(user.role, 'master_admin');
  assert.equal(user.userName, 'admin');
  assert.equal(Object.prototype.hasOwnProperty.call(user, 'token'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(user, 'refreshToken'), false);
});

test('public user payload resolves relative vendor avatar paths', () => {
  const user = publicUser({
    id: 'bf99f7e7-17f7-4f0a-98f5-0f386ee68d16',
    role: 'user',
    metadata: { vendor: { userIcon: '/user/uploaded_images/avatar.png' } }
  });
  assert.match(user.avatarUrl, /^https:\/\/.+\/user\/uploaded_images\/avatar\.png$/);
  const missing = publicUser({
    id: 'bf99f7e7-17f7-4f0a-98f5-0f386ee68d16',
    role: 'user',
    metadata: { vendor: { userIcon: 'null' } }
  });
  assert.equal(missing.avatarUrl, null);
});

test('public user payload preserves every assigned machine', () => {
  const user = publicUser({
    id: 'bf99f7e7-17f7-4f0a-98f5-0f386ee68d16',
    role: 'user',
    machine_id: '11111111-1111-4111-8111-111111111111',
    machine_ids: [
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
    ],
    metadata: {},
  });
  assert.deepEqual(user.machineIds, [
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222',
  ]);
  assert.equal(user.machineId, '11111111-1111-4111-8111-111111111111');
});

test('ordinary user request scope carries the complete machine set', () => {
  const req = { url: '/api/v1/machines' };
  applyDataScope(req, {
    user: {
      role: 'user',
      clientId: 'client-a',
      machineIds: [
        '11111111-1111-4111-8111-111111111111',
        '22222222-2222-4222-8222-222222222222',
      ],
    },
  });
  const url = new URL(req.url, 'http://localhost');
  assert.equal(
    url.searchParams.get('machineIds'),
    '11111111-1111-4111-8111-111111111111,22222222-2222-4222-8222-222222222222'
  );
  assert.equal(url.searchParams.get('machineId'), null);
  assert.equal(url.searchParams.get('clientId'), null);
});

test('tenant roles cannot bypass master-only routes with a trailing slash', () => {
  const session = { user: { role: 'client_admin', clientId: 'client-id' } };
  assert.throws(
    () => authorizeApiPath({}, '/api/v1/audit-logs/', session),
    (err) => err.code === 'FORBIDDEN'
  );
});

test('tenant roles cannot bypass master-only routes with a child path', () => {
  const session = { user: { role: 'client_admin', clientId: 'client-id' } };
  for (const path of [
    '/api/v1/audit-logs/entry-id',
    '/api/v1/notification-recipients/recipient-id',
    '/api/v1/notifications/jobs/job-id',
  ]) {
    assert.throws(
      () => authorizeApiPath({}, path, session),
      (err) => err.code === 'FORBIDDEN',
      path
    );
  }
});

test('client admins can inspect their session and vendor-scoped devices without one client binding', () => {
  const session = { user: { role: 'client_admin', vendorUserId: '51', clientId: null, machineId: null } };

  for (const path of [
    '/api/v1/auth/me',
    '/api/v1/auth/logout',
    '/api/v1/auth/refresh',
    '/api/v1/vendor-devices?pageNum=1&pageSize=100',
    '/api/v1/vendor-devices/history?deviceId=52&start=2026-10-01&end=2026-10-02&groupBy=day',
  ]) {
    const req = { url: path };
    assert.doesNotThrow(() => applyDataScope(req, session), path);
    assert.equal(req.url, path);
  }

  const machinesRequest = { url: '/api/v1/machines?limit=1000' };
  assert.doesNotThrow(() => applyDataScope(machinesRequest, session));
  assert.equal(machinesRequest.url, '/api/v1/machines?limit=1000');
});

test('a user without a machine can sign in but cannot read device data', () => {
  const session = {
    user: {
      role: 'user',
      vendorUserId: '51',
      clientId: 'client-1',
      machineId: null,
    },
  };
  const sessionRequest = { url: '/api/v1/auth/me' };
  assert.doesNotThrow(() => applyDataScope(sessionRequest, session));
  const passwordRequest = { url: '/api/v1/auth/change-password' };
  assert.doesNotThrow(() => applyDataScope(passwordRequest, session));
  assert.equal(passwordRequest.url, '/api/v1/auth/change-password');
  const avatarRequest = { url: '/api/v1/account/avatar' };
  assert.doesNotThrow(() => applyDataScope(avatarRequest, session));
  assert.equal(avatarRequest.url, '/api/v1/account/avatar');

  const machinesRequest = { url: '/api/v1/machines?limit=1000' };
  assert.throws(
    () => applyDataScope(machinesRequest, session),
    (error) => error.code === 'FORBIDDEN'
  );
});

test('multi-client admins keep an explicit client filter for route-level ownership checks', () => {
  const req = { url: '/api/v1/machines?clientId=client-a&limit=1000' };
  applyDataScope(req, { user: { role: 'client_admin', vendorUserId: '51', clientId: null, machineId: null } });
  const url = new URL(req.url, 'http://localhost');
  assert.equal(url.searchParams.get('clientId'), 'client-a');
  assert.equal(url.searchParams.get('limit'), '1000');
});

test('client admins may manage their own multi-client directory', () => {
  const session = { user: { role: 'client_admin', vendorUserId: '51' } };
  assert.doesNotThrow(() => authorizeApiPath({}, '/api/v1/clients', session));
  assert.doesNotThrow(() => authorizeApiPath({}, '/api/v1/clients/client-id', session));
});

test('only master admins may change device GHG settings', () => {
  assert.throws(
    () => authorizeApiPath({}, '/api/v1/settings/ghg', {
      user:{ role:'client_admin', vendorUserId:'51' },
    }),
    (err) => err.code === 'FORBIDDEN'
  );
  assert.doesNotThrow(() => authorizeApiPath({}, '/api/v1/settings/ghg', {
    user:{ role:'master_admin' },
  }));
});

test('client IP ignores spoofed forwarding headers unless the proxy is trusted', () => {
  const original = config.trustProxy;
  const req = {
    headers: {
      'x-real-ip': '203.0.113.9',
      'x-forwarded-for': '198.51.100.7',
    },
    socket: { remoteAddress: '127.0.0.1' },
  };

  try {
    config.trustProxy = false;
    assert.equal(clientIp(req), '127.0.0.1');

    config.trustProxy = true;
    assert.equal(clientIp(req), '203.0.113.9');
    assert.equal(clientIp({
      headers: { 'x-forwarded-for': '198.51.100.7' },
      socket: { remoteAddress: '127.0.0.1' },
    }), '127.0.0.1');
  } finally {
    config.trustProxy = original;
  }
});

test('forwarded HTTPS protocol is trusted only behind a configured proxy', () => {
  const original = config.trustProxy;
  const req = { headers: { 'x-forwarded-proto': 'https' }, socket: {} };

  try {
    config.trustProxy = false;
    assert.equal(isHttpsRequest(req), false);
    config.trustProxy = true;
    assert.equal(isHttpsRequest(req), true);
    assert.equal(isHttpsRequest({ headers: { 'x-forwarded-proto': 'http' }, socket: {} }), false);
  } finally {
    config.trustProxy = original;
  }
});
