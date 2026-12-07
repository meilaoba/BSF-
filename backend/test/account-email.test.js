import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.DATABASE_URL ||= 'postgresql://test:test@127.0.0.1:5432/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const accountRoute = fs.readFileSync(path.join(root, 'src/routes/account.js'), 'utf8');
const config = fs.readFileSync(path.join(root, 'src/config.js'), 'utf8');
const envExample = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
const server = fs.readFileSync(path.join(root, 'src/server.js'), 'utf8');

test('vendor email endpoints are configured with documented defaults', () => {
  assert.match(config, /userUpdateEmailUrl: str\(/);
  assert.match(config, /VENDOR_USER_UPDATE_EMAIL_URL',\s*'https:\/\/iot\.creekscomposter\.com:8888\/user\/updateEmail'/);
  assert.match(config, /userInfoUrl: str\('VENDOR_USER_INFO_URL', 'https:\/\/iot\.creekscomposter\.com:8888\/user\/info'\)/);
  assert.match(envExample, /VENDOR_USER_UPDATE_EMAIL_URL=https:\/\/iot\.creekscomposter\.com:8888\/user\/updateEmail/);
  assert.match(envExample, /VENDOR_USER_INFO_URL=https:\/\/iot\.creekscomposter\.com:8888\/user\/info/);
});

test('account routes expose self-service email read and update', () => {
  assert.match(server, /registerAccountRoutes\(router\)/);
  assert.match(accountRoute, /router\.get\('\/api\/v1\/account', async/);
  assert.match(accountRoute, /router\.put\('\/api\/v1\/account', async/);
  assert.match(accountRoute, /getVendorUserInfo\(\{\s*token,\s*userId: identity\.vendorUserId,/);
  assert.match(accountRoute, /updateVendorUserEmail\(\{\s*token,\s*email: requestedEmail,/);
  assert.match(accountRoute, /EMAIL_IN_USE/);
  assert.match(accountRoute, /UPDATE users[\s\S]*SET email = \$1/);
  assert.match(accountRoute, /action: 'account\.profile\.update'/);
  assert.match(accountRoute, /getVendorAccessToken\(req\.auth\)/);
});
