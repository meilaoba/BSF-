import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const account = fs.readFileSync(path.join(root, 'src/ui/pages/account.js'), 'utf8');
const users = fs.readFileSync(path.join(root, 'src/ui/pages/users.js'), 'utf8');
const apiClient = fs.readFileSync(path.join(root, 'src/ui/api-client.js'), 'utf8');
const backendApi = fs.readFileSync(path.join(root, 'src/api/backend.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const stateSource = fs.readFileSync(path.join(root, 'src/ui/state.js'), 'utf8');

test('avatar images are served through the same-origin proxy', () => {
  const sandbox = { window:{ location:{ origin:'https://app.example.test' } }, URL };
  vm.createContext(sandbox);
  vm.runInContext(stateSource, sandbox, { filename:'state.js' });
  assert.match(
    vm.runInContext("bsfAvatarImageUrl('https://vendor.example.test/user/uploaded_images/a.png')", sandbox),
    /^\/api\/v1\/account\/avatar\/image\?v=/
  );
  assert.equal(vm.runInContext("bsfAvatarImageUrl('')", sandbox), '');
  assert.equal(
    vm.runInContext("bsfAvatarImageUrl('data:image/png;base64,AAAA')", sandbox),
    'data:image/png;base64,AAAA'
  );
});

test('account password form is visible and uses the backend wiring', () => {
  assert.match(account, /const ACCOUNT_PASSWORD_CHANGE_ENABLED = true;/);
  assert.match(account, /\$\{passwordCard\}/);
  assert.match(account, /saveAccountPassword/);
  assert.match(account, /window\.BSF_API\.changePassword/);
  const sandbox = {
    currentRole:'user',
    currentUsername:'test',
    currentClient:'',
    userRecords:[],
    localStorage:{ getItem(){ return null; }, setItem(){} },
    document:{ getElementById(){ return null; } },
    bsfEscapeHtml(value){ return String(value ?? ''); },
    bsfSafeImageUrl(value){ return String(value || ''); },
    bsfAvatarImageUrl(value){ return String(value || ''); },
    setTimeout(){ return 0; },
  };
  vm.createContext(sandbox);
  vm.runInContext(account, sandbox, { filename:'account.js' });
  const html = vm.runInContext(
    "(() => { const container = { innerHTML:'' }; renderAccount(container); return container.innerHTML; })()",
    sandbox
  );
  assert.match(html, /Change Password/);
  assert.match(html, /Account Settings/);
  assert.match(apiClient, /changePassword:function\(data\)\{ return post\('\/auth\/change-password'/);
  assert.match(backendApi, /changePassword\(data\) \{ return http\.post\('\/auth\/change-password'/);
});

test('managed and unmanaged vendor users expose password reset', () => {
  assert.match(users, /resetUserPassword\(/);
  assert.match(users, /resetVendorUserPassword/);
  assert.match(users, /Temporary password:/);
  assert.match(apiClient, /resetVendorUserPassword:function/);
  assert.match(backendApi, /resetVendorUserPassword\(vendorUserId\)/);
});

test('account profile uses the signed-in email instead of the vendor username', () => {
  const sandbox = {
    currentRole:'user',
    currentUsername:'TTT',
    currentClient:'',
    userRecords:[],
    window:{
      BSF_USER_PROFILE:{
        userName:'TTT',
        fullName:'TTT',
        email:'12345678@qq.com'
      }
    },
    localStorage:{
      getItem(){ return JSON.stringify({ displayName:'TTT', email:'TTT' }); },
      setItem(){}
    },
    document:{ getElementById(){ return null; } },
    bsfEscapeHtml(value){ return String(value ?? ''); },
    bsfSafeImageUrl(value){ return String(value || ''); },
    bsfAvatarImageUrl(value){ return String(value || ''); },
    setTimeout(){ return 0; }
  };
  vm.createContext(sandbox);
  vm.runInContext(account, sandbox, { filename:'account.js' });
  const profile = vm.runInContext('accountCurrentProfile()', sandbox);
  assert.equal(profile.email, '12345678@qq.com');
});

test('account avatar uses the signed-in session image and backend upload routes', () => {
  const sandbox = {
    currentRole:'user',
    currentUsername:'TTT',
    currentClient:'',
    userRecords:[],
    window:{
      BSF_USER_PROFILE:{
        userName:'TTT',
        email:'12345678@qq.com',
        avatarUrl:'https://vendor.example.test/user/uploaded_images/session.png'
      }
    },
    localStorage:{
      getItem(){ return JSON.stringify({ avatar:'https://vendor.example.test/user/uploaded_images/stale.png' }); },
      setItem(){}
    },
    document:{ getElementById(){ return null; } },
    bsfEscapeHtml(value){ return String(value ?? ''); },
    bsfSafeImageUrl(value){ return String(value || ''); },
    bsfAvatarImageUrl(value){ return String(value || ''); },
    setTimeout(){ return 0; }
  };
  vm.createContext(sandbox);
  vm.runInContext(account, sandbox, { filename:'account.js' });
  const profile = vm.runInContext('accountCurrentProfile()', sandbox);
  assert.equal(profile.avatar, 'https://vendor.example.test/user/uploaded_images/session.png');
  const markup = vm.runInContext(
    "accountAvatarMarkup({ displayName:'TTT', email:'ttt@example.test', avatar:'https://vendor.example.test/a.png' }, 72, '')",
    sandbox
  );
  assert.match(markup, /<span>TT<\/span>/);
  assert.match(markup, /position:absolute/);
  assert.match(markup, /onerror="accountAvatarImageFailed\(this\)"/);
  assert.match(account, /uploadAccountAvatar/);
  assert.match(account, /deleteAccountAvatar/);
  assert.match(apiClient, /uploadAccountAvatar:function/);
  assert.match(apiClient, /deleteAccountAvatar:function/);
  assert.match(backendApi, /uploadAccountAvatar\(data\)/);
  assert.match(backendApi, /uploadAccountAvatar\(data\) \{ return http\.post\('\/account\/avatar', data, \{ timeoutMs: 120000 \}\); \}/);
  assert.match(backendApi, /deleteAccountAvatar\(\)/);
  assert.match(account, /10 \* 1024 \* 1024/);
  assert.match(account, /maximum 10 MB/);
  assert.match(apiClient, /uploadAccountAvatar:function\(data\)\{ return post\('\/account\/avatar', data, \{ timeoutMs:120000 \}\); \}/);
  assert.match(account, /data-avatar-initials="/);
  assert.match(account, /onerror="accountAvatarImageFailed\(this\)"/);
  assert.match(account, /bsfAvatarImageUrl\(profile\.avatar\)/);
});

test('avatar frontend scripts use a cache-busting version', () => {
  assert.match(indexHtml, /\/src\/ui\/api-client\.js\?v=20261207-avatar-compress-2/);
  assert.match(indexHtml, /\/src\/ui\/pages\/account\.js\?v=20261207-avatar-compress-2/);
});

test('account avatar is resized and encoded before upload', async () => {
  const drawn = {};
  const sandbox = {
    currentRole:'user',
    currentUsername:'TTT',
    currentClient:'',
    userRecords:[],
    window:{},
    localStorage:{ getItem(){ return null; }, setItem(){} },
    document:{
      getElementById(){ return null; },
      createElement(tag){
        assert.equal(tag, 'canvas');
        return {
          width:0,
          height:0,
          getContext(){
            return {
              fillStyle:'',
              imageSmoothingEnabled:false,
              imageSmoothingQuality:'low',
              fillRect(){},
              drawImage(image, x, y, width, height){ drawn.width = width; drawn.height = height; }
            };
          },
          toDataURL(type, quality){
            assert.equal(type, 'image/jpeg');
            assert.equal(quality, 0.85);
            return 'data:image/jpeg;base64,AAAA';
          }
        };
      }
    },
    FileReader:class {
      readAsDataURL(){
        this.result = 'data:image/png;base64,AAAA';
        this.onload();
      }
    },
    createImageBitmap:async function(){
      return { width:2048, height:1024, close(){} };
    },
    bsfEscapeHtml(value){ return String(value ?? ''); },
    bsfSafeImageUrl(value){ return String(value || ''); },
    bsfAvatarImageUrl(value){ return String(value || ''); },
    setTimeout(){ return 0; }
  };
  vm.createContext(sandbox);
  vm.runInContext(account, sandbox, { filename:'account.js' });
  const optimized = await vm.runInContext(
    'accountOptimizeAvatar({ type:"image/png" })',
    sandbox
  );
  assert.deepEqual(drawn, { width:1024, height:512 });
  assert.equal(optimized.mimeType, 'image/jpeg');
  assert.equal(optimized.dataBase64, 'AAAA');
});
