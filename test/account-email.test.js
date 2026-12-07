import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const account = fs.readFileSync(path.join(root, 'src/ui/pages/account.js'), 'utf8');
const notifications = fs.readFileSync(path.join(root, 'src/ui/notifications.js'), 'utf8');
const apiClient = fs.readFileSync(path.join(root, 'src/ui/api-client.js'), 'utf8');

function accountSandbox() {
  return {
    currentRole: 'user',
    currentUsername: 'test',
    currentClient: '',
    userRecords: [],
    localStorage: { getItem() { return null; }, setItem() {} },
    document: { getElementById() { return null; } },
    bsfEscapeHtml(value) { return String(value ?? ''); },
    bsfSafeImageUrl(value) { return String(value || ''); },
    bsfAvatarImageUrl(value) { return String(value || ''); },
    setTimeout() { return 0; },
  };
}

test('account email field is editable with the vendor 30 character limit', () => {
  const sandbox = accountSandbox();
  vm.createContext(sandbox);
  vm.runInContext(account, sandbox, { filename: 'account.js' });
  const html = vm.runInContext(
    "(() => { const container = { innerHTML:'' }; renderAccount(container); return container.innerHTML; })()",
    sandbox
  );
  assert.match(html, /id="account-email"/);
  assert.match(html, /maxlength="30"/);
  assert.match(html, /device offline alert emails/i);
  const emailInput = html.match(/<input id="account-email"[^>]*>/);
  assert.ok(emailInput);
  assert.doesNotMatch(emailInput[0], /readonly/);
  assert.match(account, /const ACCOUNT_EMAIL_MAX_LENGTH = 30;/);
  assert.match(account, /window\.BSF_API\.updateAccount\(\{ displayName:displayName, email:email \}\)/);
  assert.match(account, /window\.BSF_API\.getAccount\(\)/);
  assert.match(apiClient, /getAccount:function\(\)\{ return get\('\/account'\); \}/);
  assert.match(apiClient, /updateAccount:function\(data\)\{ return put\('\/account', data\); \}/);
});

test('notification bell lists offline devices as alert entries', () => {
  const sandbox = {
    window: {},
    devices: [
      { id: 'M-1', client: 'Acme', status: 'offline', accountStatus: 'Active', statusCapturedAt: '2026-12-07T10:00:00Z' },
      { id: 'M-2', client: 'Acme', status: 'running', accountStatus: 'Active', statusCapturedAt: '2026-12-07T10:00:00Z' },
      { id: 'M-3', client: 'Acme', status: 'offline', accountStatus: 'Retired', statusCapturedAt: '2026-12-07T10:00:00Z' },
    ],
    alerts: [],
    localStorage: { getItem() { return null; }, setItem() {} },
    document: {
      getElementById() { return null; },
      addEventListener() {},
    },
    bsfFormatTime() { return '2026-12-07 10:00:00'; },
  };
  vm.createContext(sandbox);
  vm.runInContext(notifications, sandbox, { filename: 'notifications.js' });
  const records = vm.runInContext('syncFromAlerts(); notificationRecords', sandbox);
  const offline = records.filter((item) => item.title === 'Device Offline');
  assert.equal(offline.length, 1);
  assert.equal(offline[0].device, 'M-1');
  assert.match(offline[0].detail, /Acme/);
  assert.match(offline[0].id, /^device-offline-M-1/);
  assert.equal(records.some((item) => item.device === 'M-2'), false);
  assert.equal(records.some((item) => item.device === 'M-3'), false);
});
