function accountRoleLabel(){
  return currentRole === 'admin' ? 'Master Admin' : currentRole === 'client-admin' ? 'Client Admin' : 'User';
}

function accountUserRecord(){
  if(typeof userRecords === 'undefined' || !Array.isArray(userRecords)) return null;
  const identity = String(currentUsername || '').toLowerCase();
  return userRecords.find(function(user){
    return String(user.username || '').toLowerCase() === identity
      || String(user.email || '').toLowerCase() === identity;
  }) || null;
}

function accountSessionUser(){
  if(typeof window === 'undefined') return {};
  const session = window.BSF_SESSION || {};
  return window.BSF_USER_PROFILE || window.BSF_CURRENT_USER || session.user || {};
}

function accountStorageKey(suffix){
  return 'bsf.delivery.account.' + encodeURIComponent(currentUsername || currentRole) + '.' + suffix;
}

function accountLocalProfile(){
  try { return JSON.parse(localStorage.getItem(accountStorageKey('profile')) || '{}'); }
  catch(error) { return {}; }
}

function accountSaveLocalProfile(profile){
  try { localStorage.setItem(accountStorageKey('profile'), JSON.stringify(profile)); } catch(error) {}
}

const ACCOUNT_EMAIL_MAX_LENGTH = 30;

function accountEmailValid(email){
  return email.length > 0
    && email.length <= ACCOUNT_EMAIL_MAX_LENGTH
    && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function applyAccountEmail(email){
  const value = typeof email === 'string' && email ? email : null;
  const sessionUser = accountSessionUser();
  sessionUser.email = value;
  if(window.BSF_SESSION && window.BSF_SESSION.user) window.BSF_SESSION.user.email = value;
  if(window.BSF_USER_PROFILE) window.BSF_USER_PROFILE.email = value;
  if(window.BSF_CURRENT_USER) window.BSF_CURRENT_USER.email = value;
}

function refreshAccountEmail(){
  if(typeof window === 'undefined' || !window.BSF_API_CONFIG || !window.BSF_API_CONFIG.enabled || typeof window.BSF_API.getAccount !== 'function') return;
  window.BSF_API.getAccount().then(function(result){
    const account = result && (result.account || result);
    const email = account && typeof account.email === 'string' ? account.email : '';
    if(!email) return;
    if(String(accountCurrentProfile().email || '').toLowerCase() === email.toLowerCase()) return;
    applyAccountEmail(email);
    const input = document.getElementById('account-email');
    if(input && input.dataset.dirty !== '1') input.value = email;
    const profile = accountLocalProfile();
    profile.email = email;
    accountSaveLocalProfile(profile);
  }).catch(function(){});
}

function accountInitials(name, email){
  const source = String(name || email || accountRoleLabel()).replace(/@.*/, '').replace(/[^a-zA-Z0-9]/g, '');
  return source.slice(0,2).toUpperCase() || 'AC';
}

function accountCurrentProfile(){
  const local = accountLocalProfile();
  const record = accountUserRecord();
  const sessionUser = accountSessionUser();
  const username = String(currentUsername || '');
  const displayName = local.displayName
    || sessionUser.fullName
    || sessionUser.userName
    || (record && record.name)
    || username.replace(/@.*/, '')
    || accountRoleLabel();
  const email = sessionUser.email
    || (record && record.email)
    || (username.includes('@') ? username : '—');
  const hasSessionUser = Boolean(sessionUser.id || sessionUser.userName || sessionUser.email);
  return {
    displayName:displayName,
    email:email,
    avatar:hasSessionUser
      ? bsfSafeImageUrl(sessionUser.avatarUrl)
      : (bsfSafeImageUrl(local.avatar) || '')
  };
}

function accountAvatarMarkup(profile, size, id){
  const style = 'position:relative;width:' + size + 'px;height:' + size + 'px;border-radius:50%;display:flex;align-items:center;justify-content:center;overflow:hidden;background:linear-gradient(135deg,#3b82f6,#2563eb);font-weight:700;font-size:' + Math.round(size * 0.34) + 'px;color:#fff;';
  const avatar = bsfAvatarImageUrl(profile.avatar);
  const initials = bsfEscapeHtml(accountInitials(profile.displayName, profile.email));
  const image = avatar
    ? '<img src="' + bsfEscapeHtml(avatar) + '" alt="" onerror="accountAvatarImageFailed(this)" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;" />'
    : '';
  return '<div id="' + bsfEscapeHtml(id || '') + '" style="' + style + '" data-avatar-initials="' + initials + '"><span>' + initials + '</span>' + image + '</div>';
}

function accountAvatarImageFailed(img){
  const parent = img && img.parentNode;
  if(!parent) return;
  const initials = parent.getAttribute('data-avatar-initials') || '';
  if(img) img.remove();
  parent.textContent = initials;
}

function applyStoredAccountProfile(){
  const profile = accountCurrentProfile();
  const headerName = document.getElementById('user-name');
  const headerAvatar = document.getElementById('user-avatar');
  if(headerName) headerName.textContent = profile.displayName;
  if(headerAvatar){
    const avatar = bsfAvatarImageUrl(profile.avatar);
    const initials = accountInitials(profile.displayName, profile.email);
    headerAvatar.setAttribute('data-avatar-initials', initials);
    headerAvatar.style.position = 'relative';
    headerAvatar.innerHTML = '<span>' + bsfEscapeHtml(initials) + '</span>' + (avatar
      ? '<img src="' + bsfEscapeHtml(avatar) + '" alt="" onerror="accountAvatarImageFailed(this)" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:50%;" />'
      : '');
  }
}

function accountToast(message, type){
  let toast = document.getElementById('account-toast');
  if(!toast){ toast = document.createElement('div'); toast.id = 'account-toast'; document.body.appendChild(toast); }
  const success = type !== 'error';
  toast.textContent = message;
  toast.style.cssText = 'position:fixed;top:20px;right:20px;z-index:100000;padding:12px 18px;border-radius:8px;color:' + (success ? '#e2e8f0' : '#fecaca') + ';background:' + (success ? '#065f46' : '#7f1d1d') + ';border:1px solid ' + (success ? '#10b981' : '#ef4444') + ';box-shadow:0 12px 30px rgba(0,0,0,.35);font-size:13px;font-weight:600;';
  setTimeout(function(){ if(toast) toast.remove(); }, 3200);
}

const ACCOUNT_PASSWORD_CHANGE_ENABLED = true;
const ACCOUNT_AVATAR_MAX_INPUT_BYTES = 10 * 1024 * 1024;
const ACCOUNT_AVATAR_MAX_DIMENSION = 1024;
const ACCOUNT_AVATAR_QUALITY = 0.85;

function accountReadFileDataUrl(file){
  return new Promise(function(resolve, reject){
    const reader = new FileReader();
    reader.onload = function(){ resolve(String(reader.result || '')); };
    reader.onerror = function(){ reject(new Error('This image could not be read')); };
    reader.readAsDataURL(file);
  });
}

async function accountDecodeAvatar(file, dataUrl){
  if(typeof createImageBitmap === 'function'){
    try {
      return await createImageBitmap(file, { imageOrientation:'from-image' });
    } catch(error) {}
  }
  return new Promise(function(resolve, reject){
    const image = new Image();
    image.onload = function(){ resolve(image); };
    image.onerror = function(){ reject(new Error('This image could not be decoded')); };
    image.src = dataUrl;
  });
}

async function accountOptimizeAvatar(file){
  const dataUrl = await accountReadFileDataUrl(file);
  const image = await accountDecodeAvatar(file, dataUrl);
  const sourceWidth = Number(image.naturalWidth || image.width);
  const sourceHeight = Number(image.naturalHeight || image.height);
  if(!sourceWidth || !sourceHeight) throw new Error('This image has invalid dimensions');

  const scale = Math.min(1, ACCOUNT_AVATAR_MAX_DIMENSION / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if(!context) throw new Error('Image processing is unavailable');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0, width, height);
  if(typeof image.close === 'function') image.close();

  const optimized = canvas.toDataURL('image/jpeg', ACCOUNT_AVATAR_QUALITY);
  const comma = optimized.indexOf(',');
  const match = /^data:([^;]+);base64,/i.exec(optimized);
  if(comma < 0 || !match){
    throw new Error('This image could not be optimized');
  }
  return {
    mimeType:match[1].toLowerCase(),
    dataBase64:optimized.slice(comma + 1)
  };
}

function renderAccount(container){
  const roleLabel = accountRoleLabel();
  const profile = accountCurrentProfile();
  const passwordCard = ACCOUNT_PASSWORD_CHANGE_ENABLED ? `
      <div style="background:#1e293b;border-radius:12px;padding:24px;border:1px solid #334155;">
        <h3 style="font-size:14px;font-weight:600;color:#94a3b8;margin:0 0 18px;text-transform:uppercase;letter-spacing:.5px;">Change Password</h3>
        <label style="display:block;font-size:12px;color:#94a3b8;margin-bottom:6px;">Current Password</label>
        <input id="account-current-password" type="password" placeholder="Enter current password" style="width:100%;box-sizing:border-box;padding:10px 14px;background:#0f172a;border:1px solid #334155;border-radius:8px;color:#e2e8f0;font-size:14px;margin-bottom:14px;" />
        <label style="display:block;font-size:12px;color:#94a3b8;margin-bottom:6px;">New Password</label>
        <input id="account-new-password" type="password" placeholder="At least 8 characters" style="width:100%;box-sizing:border-box;padding:10px 14px;background:#0f172a;border:1px solid #334155;border-radius:8px;color:#e2e8f0;font-size:14px;margin-bottom:14px;" />
        <label style="display:block;font-size:12px;color:#94a3b8;margin-bottom:6px;">Confirm New Password</label>
        <input id="account-confirm-password" type="password" placeholder="Repeat new password" style="width:100%;box-sizing:border-box;padding:10px 14px;background:#0f172a;border:1px solid #334155;border-radius:8px;color:#e2e8f0;font-size:14px;" />
        <p style="margin:10px 0 0;color:#64748b;font-size:11px;">Use at least 8 characters.</p>
        <button onclick="saveAccountPassword()" style="width:100%;margin-top:18px;padding:11px 18px;background:#3b82f6;border:none;border-radius:8px;color:#fff;font-weight:600;font-size:13px;cursor:pointer;">Update Password</button>
      </div>` : '';
  container.innerHTML = `
    <div style="margin-bottom:24px;">
      <h2 style="font-size:22px;font-weight:700;color:#f8fafc;margin:0 0 8px;">Account Settings</h2>
      <p style="color:#64748b;font-size:14px;margin:0;">Manage your profile and security preferences</p>
    </div>
    <div style="display:grid;grid-template-columns:${ACCOUNT_PASSWORD_CHANGE_ENABLED ? '1fr 1fr' : 'minmax(0, 640px)'};gap:16px;align-items:start;">
      <div style="background:#1e293b;border-radius:12px;padding:24px;border:1px solid #334155;">
        <h3 style="font-size:14px;font-weight:600;color:#94a3b8;margin:0 0 18px;text-transform:uppercase;letter-spacing:.5px;">Profile</h3>
        <div style="display:flex;align-items:center;gap:16px;margin-bottom:22px;">
          <div id="account-avatar-preview">${accountAvatarMarkup(profile, 72, '')}</div>
          <div style="display:flex;flex-direction:column;gap:8px;">
            <label style="padding:8px 14px;background:#334155;border-radius:8px;color:#e2e8f0;font-size:12px;font-weight:600;cursor:pointer;text-align:center;">Upload Photo<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onchange="handleAccountAvatarSelect(event)" style="display:none;" /></label>
            ${profile.avatar ? '<button onclick="removeAccountAvatar()" style="padding:7px 14px;background:#7f1d1d;border:none;border-radius:8px;color:#fff;font-size:12px;font-weight:600;cursor:pointer;">Remove Photo</button>' : ''}
            <span style="color:#64748b;font-size:11px;">JPG / PNG, maximum 10 MB</span>
          </div>
        </div>
        <label style="display:block;font-size:12px;color:#94a3b8;margin-bottom:6px;">Display Name</label>
        <input id="account-display-name" type="text" value="${bsfEscapeHtml(profile.displayName)}" style="width:100%;box-sizing:border-box;padding:10px 14px;background:#0f172a;border:1px solid #334155;border-radius:8px;color:#e2e8f0;font-size:14px;margin-bottom:14px;" />
        <label style="display:block;font-size:12px;color:#94a3b8;margin-bottom:6px;">Email</label>
        <input id="account-email" type="email" maxlength="30" value="${bsfEscapeHtml(profile.email)}" oninput="this.dataset.dirty='1'" style="width:100%;box-sizing:border-box;padding:10px 14px;background:#0f172a;border:1px solid #334155;border-radius:8px;color:#e2e8f0;font-size:14px;margin-bottom:6px;" />
        <p style="margin:0 0 14px;color:#64748b;font-size:11px;">Receives device offline alert emails. Maximum 30 characters.</p>
        <label style="display:block;font-size:12px;color:#94a3b8;margin-bottom:6px;">Role</label>
        <input type="text" value="${roleLabel}" readonly style="width:100%;box-sizing:border-box;padding:10px 14px;background:#111827;border:1px solid #334155;border-radius:8px;color:#94a3b8;font-size:14px;" />
        <button onclick="saveAccountProfile()" style="width:100%;margin-top:18px;padding:11px 18px;background:#10b981;border:none;border-radius:8px;color:#fff;font-weight:600;font-size:13px;cursor:pointer;">Save Profile</button>
      </div>
      ${passwordCard}
    </div>
  `;
  applyStoredAccountProfile();
  refreshAccountEmail();
}

function handleAccountAvatarSelect(event){
  const file = event && event.target && event.target.files ? event.target.files[0] : null;
  if(!file) return;
  if(file.size > ACCOUNT_AVATAR_MAX_INPUT_BYTES){ accountToast('Image must be 10 MB or smaller', 'error'); event.target.value = ''; return; }
  if(!['image/png','image/jpeg','image/webp','image/gif'].includes(String(file.type || '').toLowerCase())){
    accountToast('Use a PNG, JPG, WebP or GIF image', 'error');
    event.target.value = '';
    return;
  }
  if(!window.BSF_API_CONFIG || !window.BSF_API_CONFIG.enabled || typeof window.BSF_API.uploadAccountAvatar !== 'function'){
    accountToast('Avatar upload is temporarily unavailable', 'error');
    return;
  }
  (async function(){
    let optimized;
    try {
      optimized = await accountOptimizeAvatar(file);
    } catch(error) {
      accountToast('Avatar processing failed: ' + error.message, 'error');
      return;
    }

    let result;
    try {
      result = await window.BSF_API.uploadAccountAvatar({
        fileName:file.name,
        mimeType:optimized.mimeType,
        dataBase64:optimized.dataBase64
      });
    } catch(error) {
      accountToast('Avatar update failed: ' + error.message, 'error');
      return;
    }
    applyAccountAvatar(result && result.avatarUrl);
    renderAccount(document.getElementById('page-content'));
    accountToast('Avatar updated');
  })().catch(function(error){
    accountToast('Avatar update failed: ' + error.message, 'error');
  });
}

function applyAccountAvatar(avatarUrl){
  const safeAvatar = bsfSafeImageUrl(avatarUrl);
  const sessionUser = accountSessionUser();
  sessionUser.avatarUrl = safeAvatar || null;
  if(window.BSF_SESSION && window.BSF_SESSION.user){
    window.BSF_SESSION.user.avatarUrl = sessionUser.avatarUrl;
  }
  if(window.BSF_USER_PROFILE) window.BSF_USER_PROFILE.avatarUrl = sessionUser.avatarUrl;
  if(window.BSF_CURRENT_USER) window.BSF_CURRENT_USER.avatarUrl = sessionUser.avatarUrl;
  const profile = accountLocalProfile();
  if(safeAvatar) profile.avatar = safeAvatar;
  else delete profile.avatar;
  accountSaveLocalProfile(profile);
  applyStoredAccountProfile();
}

async function removeAccountAvatar(){
  if(!window.BSF_API_CONFIG || !window.BSF_API_CONFIG.enabled || typeof window.BSF_API.deleteAccountAvatar !== 'function'){
    accountToast('Avatar removal is temporarily unavailable', 'error');
    return;
  }
  try {
    await window.BSF_API.deleteAccountAvatar();
  } catch(error) {
    accountToast('Avatar removal failed: ' + error.message, 'error');
    return;
  }
  applyAccountAvatar(null);
  renderAccount(document.getElementById('page-content'));
  accountToast('Avatar removed');
}

async function saveAccountProfile(){
  const nameInput = document.getElementById('account-display-name');
  const emailInput = document.getElementById('account-email');
  const displayName = nameInput ? nameInput.value.trim() : '';
  const email = emailInput ? emailInput.value.trim() : '';
  if(!displayName){ accountToast('Display Name is required', 'error'); return; }
  if(!email){ accountToast('Email is required', 'error'); return; }
  if(email.length > ACCOUNT_EMAIL_MAX_LENGTH){ accountToast('Email must be at most 30 characters', 'error'); return; }
  if(!accountEmailValid(email)){ accountToast('Enter a valid email address', 'error'); return; }

  let savedEmail = email;
  if(window.BSF_API_CONFIG && window.BSF_API_CONFIG.enabled){
    let result;
    try { result = await window.BSF_API.updateAccount({ displayName:displayName, email:email }); }
    catch(error){ accountToast('Profile update failed: ' + error.message, 'error'); return; }
    if(result && typeof result.email === 'string' && result.email) savedEmail = result.email;
  }
  applyAccountEmail(savedEmail);
  const profile = accountLocalProfile();
  profile.displayName = displayName;
  profile.email = savedEmail;
  accountSaveLocalProfile(profile);
  renderAccount(document.getElementById('page-content'));
  accountToast((window.BSF_API_CONFIG && window.BSF_API_CONFIG.enabled) ? 'Profile updated' : 'Profile saved');
}

async function saveAccountPassword(){
  const currentPassword = (document.getElementById('account-current-password') || {}).value || '';
  const newPassword = (document.getElementById('account-new-password') || {}).value || '';
  const confirmPassword = (document.getElementById('account-confirm-password') || {}).value || '';
  if(!currentPassword || !newPassword || !confirmPassword){ accountToast('Please complete all password fields', 'error'); return; }
  if(newPassword.length < 8){ accountToast('New password must be at least 8 characters', 'error'); return; }
  if(newPassword !== confirmPassword){ accountToast('New passwords do not match', 'error'); return; }
  if(newPassword === currentPassword){ accountToast('New password must be different', 'error'); return; }
  if(!window.BSF_API_CONFIG || !window.BSF_API_CONFIG.enabled){
    accountToast('Password update is temporarily unavailable', 'error');
    return;
  }
  try {
    await window.BSF_API.changePassword({ currentPassword:currentPassword, newPassword:newPassword });
    document.getElementById('account-current-password').value = '';
    document.getElementById('account-new-password').value = '';
    document.getElementById('account-confirm-password').value = '';
    accountToast('Password updated');
  } catch(error) {
    accountToast('Password update failed: ' + error.message, 'error');
  }
}
