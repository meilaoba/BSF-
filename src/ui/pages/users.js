let userRecords = [];
let selectedUserKey = '';

function userSelectionKey(user){
  if(!user) return '';
  if(user.id) return 'local:' + user.id;
  if(user.vendorUserId) return 'vendor:' + user.vendorUserId;
  return '';
}

function selectedUserRecord(){
  return userRecords.find(function(user){ return userSelectionKey(user) === selectedUserKey; }) || null;
}

function selectUserAction(key){
  const nextKey = String(key || '');
  selectedUserKey = selectedUserKey === nextKey ? '' : nextKey;
  renderUsers(document.getElementById('page-content'));
}

function clearUserSelection(){
  selectedUserKey = '';
  renderUsers(document.getElementById('page-content'));
}

async function runSelectedUserAction(action){
  const user = selectedUserRecord();
  if(!user) return;
  if(action === 'edit' && user.id) return openUserModal(user.id);
  if(action === 'devices' && user.id && user.vendorUserId) return openUserAssignmentModal(user.id);
  if(action === 'reset' && user.vendorUserId) return resetUserPassword(user.vendorUserId);
  if(action === 'delete'){
    if(user.id) return deleteUserRecord(user.id);
    if(user.vendorUserId) return deleteVendorUserRecord(user.vendorUserId);
  }
}

function userToolbarButton(label, action, variant, enabled){
  return '<button type="button" class="user-action-button user-action-' + variant + '" ' +
    'onclick="runSelectedUserAction(\'' + action + '\')" ' +
    (enabled ? '' : 'disabled ') +
    'aria-disabled="' + (enabled ? 'false' : 'true') + '">' + label + '</button>';
}

function renderUsers(container){
  const users = isClientScopedRole() ? userRecords.filter(function(user){ return user.client === currentClient; }) : userRecords;
  const safeUsers = users.map(function(user){
    const safe = Object.assign({}, user);
    ['name','username','email','role','client','machineId','status'].forEach(function(key){ safe[key] = bsfEscapeHtml(user[key]); });
    safe.assignedDevices = (user.machineNames || []).map(bsfEscapeHtml).join(', ');
    safe.userId = String(user.id || '').replace(/[^a-zA-Z0-9-]/g, '');
    safe.vendorUserId = String(user.vendorUserId || '').replace(/[^0-9]/g, '');
    safe.selectionKey = userSelectionKey(user);
    safe.selected = safe.selectionKey === selectedUserKey;
    safe.displayRole = user.isManaged === false ? 'Unmanaged' : user.role;
    safe.statusStyle = user.statusValue === 'disabled'
      ? 'background:rgba(239,68,68,0.15);color:#ef4444;'
      : user.statusValue === 'invited'
        ? 'background:rgba(245,158,11,0.15);color:#f59e0b;'
        : 'background:rgba(16,185,129,0.15);color:#10b981;';
    return safe;
  });
  if(selectedUserKey && !safeUsers.some(function(user){ return user.selectionKey === selectedUserKey; })){
    selectedUserKey = '';
  }
  const selectedUser = selectedUserRecord();
  const selectedLabel = selectedUser
    ? (selectedUser.username || selectedUser.name || selectedUser.email || 'Selected user')
    : 'No user selected';
  const canEdit = Boolean(selectedUser && selectedUser.id);
  const canDevices = Boolean(selectedUser && selectedUser.id && selectedUser.vendorUserId);
  const canReset = Boolean(selectedUser && selectedUser.vendorUserId);
  const canDelete = Boolean(selectedUser && (selectedUser.id || selectedUser.vendorUserId));
  container.innerHTML = `
    <div style="margin-bottom:24px;">
      <h2 style="font-size:22px;font-weight:700;color:#f8fafc;margin:0 0 8px;">User Management</h2>
      <p style="color:#64748b;font-size:14px;margin:0;">Manage platform users, roles and access permissions</p>
    </div>
    <div class="user-command-bar">
      <div class="user-command-main">
        <button class="user-add-button" onclick="openUserModal()">+ Add User</button>
        <input type="text" placeholder="Search users..." class="user-search-input" />
      </div>
      <div class="user-command-actions">
        <div class="user-selection-summary${selectedUser ? ' has-selection' : ''}">
          <span>${selectedUser ? 'Selected user' : 'Select a user from the table'}</span>
          <div class="user-selection-name">
            <strong>${bsfEscapeHtml(selectedLabel)}</strong>
            ${selectedUser ? '<button type="button" class="user-selection-clear" onclick="event.stopPropagation();clearUserSelection();" aria-label="Clear user selection" title="Clear selection">Clear</button>' : ''}
          </div>
        </div>
        <div class="user-toolbar-actions">
          ${userToolbarButton('Edit', 'edit', 'secondary', canEdit)}
          ${userToolbarButton('Devices', 'devices', 'primary', canDevices)}
          ${userToolbarButton('Reset Password', 'reset', 'warning', canReset)}
          ${userToolbarButton('Delete', 'delete', 'danger', canDelete)}
        </div>
      </div>
    </div>
    <div style="background:#1e293b;border-radius:12px;border:1px solid #334155;overflow:hidden;">
      <table style="width:100%;border-collapse:collapse;font-size:13px;">
        <thead><tr style="background:#0f172a;border-bottom:1px solid #334155;">
          <th style="padding:14px 14px;text-align:center;color:#94a3b8;font-weight:600;width:52px;">Select</th>
          <th style="padding:14px 20px;text-align:left;color:#94a3b8;font-weight:600;">Username</th>
          <th style="padding:14px 20px;text-align:left;color:#94a3b8;font-weight:600;">Email</th>
          <th style="padding:14px 20px;text-align:left;color:#94a3b8;font-weight:600;">Role</th>
          <th style="padding:14px 20px;text-align:left;color:#94a3b8;font-weight:600;">Client</th>
          <th style="padding:14px 20px;text-align:left;color:#94a3b8;font-weight:600;">Assigned Devices</th>
          <th style="padding:14px 20px;text-align:left;color:#94a3b8;font-weight:600;">Status</th>
        </tr></thead>
        <tbody>
          ${safeUsers.map((u,i)=>`
            <tr class="user-table-row${u.selected?' is-selected':''}" onclick="selectUserAction('${u.selectionKey}')">
              <td class="user-select-cell">
                <input type="radio" name="user-selection" value="${u.selectionKey}" ${u.selected?'checked':''} onclick="event.stopPropagation();selectUserAction('${u.selectionKey}')" aria-label="${u.selected ? 'Deselect' : 'Select'} ${u.username || u.name || 'user'}" />
              </td>
              <td style="padding:14px 20px;color:#f8fafc;font-weight:600;">${u.username || u.name || '—'}</td>
              <td style="padding:14px 20px;color:#94a3b8;">${u.email}</td>
              <td style="padding:14px 20px;"><span style="padding:4px 10px;border-radius:20px;font-size:11px;font-weight:600;background:${u.displayRole==='Master Admin'?'rgba(239,68,68,0.15)':u.displayRole==='Client Admin'?'rgba(59,130,246,0.15)':u.displayRole==='Unmanaged'?'rgba(148,163,184,0.15)':'rgba(16,185,129,0.15)'};color:${u.displayRole==='Master Admin'?'#ef4444':u.displayRole==='Client Admin'?'#3b82f6':u.displayRole==='Unmanaged'?'#94a3b8':'#10b981'};">${u.displayRole}</span></td>
              <td style="padding:14px 20px;color:#e2e8f0;">${u.client}</td>
              <td style="padding:14px 20px;color:#94a3b8;">${u.assignedDevices || u.machineName || "—"}</td>
              <td style="padding:14px 20px;"><span style="padding:4px 10px;border-radius:20px;font-size:11px;font-weight:600;${u.statusStyle}">${u.status}</span></td>
            </tr>
          `).join('')}
          ${safeUsers.length ? '' : '<tr><td colspan="7" style="padding:28px 20px;text-align:center;color:#64748b;">No users available.</td></tr>'}
        </tbody>
      </table>
    </div>
  `;
}

function userClientOptions(selectedId){
  const profile = window.BSF_USER_PROFILE || window.BSF_CURRENT_USER || {};
  const scoped = isClientScopedRole();
  const list = scoped
    ? [{ id:profile.clientId || '', name:currentClient || '' }]
    : clientRecords;
  const placeholder = scoped ? '' : '<option value="">Select Customer</option>';
  return placeholder + list.map(function(client){
    const selected = String(selectedId || (scoped ? profile.clientId : '')) === String(client.id);
    return '<option value="' + clientEscape(client.id) + '"' + (selected ? ' selected' : '') + '>' + clientEscape(client.name || 'Unassigned') + '</option>';
  }).join('');
}

function userMobileValidationMessage(value){
  const raw=String(value || '').trim();
  if(!raw) return '';
  if(!/^\+?[\d\s]+$/.test(raw)){
    return 'Phone number can only contain digits and spaces, with an optional leading +';
  }
  const normalized=raw.replace(/\s+/g, '');
  const hasCountryCode=normalized.startsWith('+');
  const digits=hasCountryCode ? normalized.slice(1) : normalized;
  if(!/^\d{6,15}$/.test(digits)) return 'Phone number must be 6–15 digits';
  if(/^(\d)\1+$/.test(digits)) return 'Please enter a real phone number, not repeated digits';
  if(!hasCountryCode && !(digits.length===8 || (digits.length===11 && digits.startsWith('1')))){
    return 'Cannot determine the country code; please include it, e.g. +852 or +86';
  }
  return '';
}

function setUserMobileValidationMessage(message){
  const input=document.getElementById('user-mobile-input');
  const error=document.getElementById('user-mobile-error');
  if(input){
    input.style.borderColor=message ? '#ef4444' : '#334155';
    input.setAttribute('aria-invalid', message ? 'true' : 'false');
  }
  if(error){
    error.textContent=message || '';
    error.style.display=message ? 'block' : 'none';
  }
}

function validateUserMobileField(){
  const input=document.getElementById('user-mobile-input');
  const message=userMobileValidationMessage(input ? input.value : '');
  setUserMobileValidationMessage(message);
  return !message;
}

function openUserModal(userRef){
  const isAdd = userRef === undefined || userRef === null || userRef === '';
  const index = isAdd
    ? -1
    : (typeof userRef === 'number'
      ? userRef
      : userRecords.findIndex(function(user){ return String(user.id) === String(userRef); }));
  const isEdit = index >= 0;
  if(!isAdd && typeof userRef !== 'number' && !isEdit){
    alert('User record was not found. Refresh the page and try again.');
    return;
  }
  const user = isEdit ? userRecords[index] : {id:'',username:'',name:'',email:'',phone:'',role:'User',roleValue:'user',client:'',clientId:'',machineId:'',status:'Active',statusValue:'active'};
  if(isEdit && user.isManaged === false){
    alert('This vendor account is not linked to a BSF user. It is read-only until it is linked.');
    return;
  }
  let modal = document.getElementById('user-modal');
  if(!modal){ modal = document.createElement('div'); modal.id='user-modal'; document.body.appendChild(modal); }
  modal.dataset.editIndex = isEdit ? String(index) : '';
  const clientScoped = isClientScopedRole();
  const clientAdmin = typeof currentRole !== 'undefined' && currentRole === 'client-admin';
  const availableRoles = clientAdmin || !isEdit ? ['User'] : ['Master Admin','Client Admin','User'];
  const roles = availableRoles.map(function(role){ return '<option value="' + role + '"' + (user.role===role?' selected':'') + '>' + role + '</option>'; }).join('');
  const clientSelectAttrs = clientScoped ? ' disabled' : '';
  const clientSelectStyle = clientScoped ? 'background:#111827;color:#94a3b8;cursor:not-allowed;' : 'background:#0f172a;color:#e2e8f0;cursor:pointer;';
  const fieldStyle = 'width:100%;box-sizing:border-box;padding:10px 14px;background:#0f172a;border:1px solid #334155;border-radius:8px;color:#e2e8f0;font-size:14px;margin-bottom:14px;';
  modal.innerHTML = '<div style="position:fixed;inset:0;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;z-index:9999;padding:20px;">' +
    '<div style="width:min(620px,100%);max-height:92vh;overflow:auto;background:#1e293b;border:1px solid #334155;border-radius:12px;padding:24px;box-shadow:0 25px 50px -12px rgba(0,0,0,.5);">' +
      '<h3 style="margin:0 0 18px;color:#f8fafc;font-size:18px;">' + (isEdit ? 'Edit User' : 'Add User') + '</h3>' +
      '<label style="display:block;color:#94a3b8;font-size:12px;font-weight:600;margin-bottom:6px;">Username</label>' +
      '<input id="user-username-input" value="' + clientEscape(user.username || user.email) + '" style="' + fieldStyle + '" />' +
      '<label style="display:block;color:#94a3b8;font-size:12px;font-weight:600;margin-bottom:6px;">Email</label>' +
      '<input id="user-email-input" type="email" value="' + clientEscape(user.email) + '" style="' + fieldStyle + '" />' +
      '<label style="display:block;color:#94a3b8;font-size:12px;font-weight:600;margin-bottom:6px;">Mobile</label>' +
      '<div style="margin-bottom:14px;">' +
        '<input id="user-mobile-input" type="tel" inputmode="tel" autocomplete="tel" value="' + clientEscape(user.phone) + '" oninput="validateUserMobileField()" aria-describedby="user-mobile-hint user-mobile-error" style="' + fieldStyle.replace('margin-bottom:14px;','margin-bottom:6px;') + '" />' +
        '<div id="user-mobile-hint" style="color:#64748b;font-size:12px;line-height:1.45;">Please enter the account holder\'s mobile number, including the country code if applicable, e.g. +852 9123 4567</div>' +
        '<div id="user-mobile-error" role="alert" aria-live="polite" style="display:none;color:#f87171;font-size:12px;line-height:1.45;margin-top:5px;"></div>' +
      '</div>' +
      (isEdit ? '' : '<label style="display:block;color:#94a3b8;font-size:12px;font-weight:600;margin-bottom:6px;">Initial Password</label><input id="user-password-input" type="password" placeholder="Required for a new user" style="' + fieldStyle + '" />') +
      '<label style="display:block;color:#94a3b8;font-size:12px;font-weight:600;margin-bottom:6px;">Role</label>' +
      '<select id="user-role-input" style="' + fieldStyle + '">' + roles + '</select>' +
      '<div style="display:' + (clientAdmin ? 'none' : 'block') + ';">' +
        '<label style="display:block;color:#94a3b8;font-size:12px;font-weight:600;margin-bottom:6px;">Linked Client</label>' +
        '<select id="user-client-input"' + clientSelectAttrs + ' style="' + fieldStyle + clientSelectStyle + '">' + userClientOptions(user.clientId) + '</select>' +
      '</div>' +
      '<label style="display:block;color:#94a3b8;font-size:12px;font-weight:600;margin-bottom:6px;">Status</label>' +
      '<select id="user-status-input" style="' + fieldStyle + '"><option value="active"' + (user.statusValue!=='disabled'?' selected':'') + '>Active</option><option value="disabled"' + (user.statusValue==='disabled'?' selected':'') + '>Disabled</option></select>' +
      '<div style="display:flex;justify-content:flex-end;gap:10px;margin-top:20px;"><button onclick="closeUserModal()" style="padding:9px 18px;background:#334155;border:none;border-radius:8px;color:#e2e8f0;font-size:13px;cursor:pointer;">Cancel</button><button onclick="saveUserModal()" style="padding:9px 18px;background:#10b981;border:none;border-radius:8px;color:#fff;font-size:13px;font-weight:600;cursor:pointer;">Save</button></div>' +
    '</div></div>';
}

function closeUserModal(){ const modal=document.getElementById('user-modal'); if(modal) modal.remove(); }

async function saveUserModal(){
  const modal=document.getElementById('user-modal'); if(!modal) return;
  const userName=(document.getElementById('user-username-input')||{}).value ? document.getElementById('user-username-input').value.trim() : '';
  const email=(document.getElementById('user-email-input')||{}).value ? document.getElementById('user-email-input').value.trim() : '';
  const mobile=(document.getElementById('user-mobile-input')||{}).value ? document.getElementById('user-mobile-input').value.trim() : '';
  const password=(document.getElementById('user-password-input')||{}).value || '';
  const role=(document.getElementById('user-role-input')||{}).value || 'User';
  const clientId=(document.getElementById('user-client-input')||{}).value || '';
  const statusValue=(document.getElementById('user-status-input')||{}).value || 'active';
  const editIndex=modal.dataset.editIndex===''?-1:Number(modal.dataset.editIndex);
  const existing=editIndex>=0?userRecords[editIndex]:null;
  if(!userName){ alert('Username is required'); return; }
  if(!existing && !mobile){
    setUserMobileValidationMessage('Please enter a phone number');
    const input=document.getElementById('user-mobile-input');
    if(input && input.focus) input.focus();
    return;
  }
  if(mobile){
    const mobileError=userMobileValidationMessage(mobile);
    if(mobileError){
      setUserMobileValidationMessage(mobileError);
      const input=document.getElementById('user-mobile-input');
      if(input && input.focus) input.focus();
      return;
    }
  }
  if(!existing && !password){ alert('Initial Password is required for a new user'); return; }
  const payload={id:existing?existing.id:'',userName:userName,email:email,mobile:mobile,password:password,role:role,clientId:clientId || null,status:statusValue};
  if(window.BSF_API_CONFIG && window.BSF_API_CONFIG.enabled){
    try{ if(existing) await window.BSF_API.updateUser(existing.id,payload); else await window.BSF_API.createUser(payload); }catch(error){ alert('Save failed: '+error.message); return; }
  }
  if(window.BSF_LOAD_DIRECTORY_DATA) await window.BSF_LOAD_DIRECTORY_DATA();
  closeUserModal(); renderUsers(document.getElementById('page-content'));
}

async function deleteUserRecord(userRef){
  const index = typeof userRef === 'number'
    ? userRef
    : userRecords.findIndex(function(user){ return String(user.id) === String(userRef); });
  const user=userRecords[index];
  if(!user){ alert('User record was not found. Refresh the page and try again.'); return; }
  if(!user.id){ alert('User record is incomplete. Refresh the page and try again.'); return; }
  const deleteTarget = user.vendorUserId ? 'from BSF and the vendor system' : 'from BSF local records';
  if(!confirm('Permanently delete user "'+(user.username || user.name)+'" '+deleteTarget+'? This cannot be undone.')) return;
  if(window.BSF_API_CONFIG && window.BSF_API_CONFIG.enabled){
    try{ await window.BSF_API.deleteUser(user.id); }catch(error){ alert('Delete failed: '+error.message); return; }
  }
  userRecords.splice(index, 1);
  if(window.BSF_LOAD_DIRECTORY_DATA) await window.BSF_LOAD_DIRECTORY_DATA();
  renderUsers(document.getElementById('page-content'));
}

async function deleteVendorUserRecord(vendorUserId){
  const vendorId = Number(vendorUserId);
  if(!Number.isInteger(vendorId) || vendorId < 1){
    alert('Vendor account id is invalid');
    return;
  }
  const user = userRecords.find(function(item){ return String(item.vendorUserId) === String(vendorId) && !item.id; });
  const label = user ? (user.username || user.name || String(vendorId)) : String(vendorId);
  if(!window.BSF_API || typeof window.BSF_API.deleteVendorUser !== 'function'){
    alert('Vendor account deletion API is unavailable');
    return;
  }
  if(!confirm('Permanently delete vendor account "'+label+'"? This cannot be undone. There is no linked BSF user record.')) return;
  try {
    await window.BSF_API.deleteVendorUser(vendorId);
  } catch(error) {
    alert('Vendor account deletion failed: ' + error.message);
    return;
  }
  if(window.BSF_LOAD_DIRECTORY_DATA) await window.BSF_LOAD_DIRECTORY_DATA();
  renderUsers(document.getElementById('page-content'));
}

async function resetUserPassword(vendorUserId){
  const vendorId = Number(vendorUserId);
  if(!Number.isInteger(vendorId) || vendorId < 1){
    alert('Vendor account id is invalid');
    return;
  }
  if(!window.BSF_API || typeof window.BSF_API.resetVendorUserPassword !== 'function'){
    alert('Vendor password reset API is unavailable');
    return;
  }
  const user = userRecords.find(function(item){ return String(item.vendorUserId) === String(vendorId); });
  const label = user ? (user.username || user.name || String(vendorId)) : String(vendorId);
  if(!confirm('Reset the vendor password for "'+label+'" to the default password 123456?')) return;
  try {
    const result = await window.BSF_API.resetVendorUserPassword(vendorId);
    const temporaryPassword = result && result.temporaryPassword ? result.temporaryPassword : '123456';
    alert('Password reset successfully. Temporary password: ' + temporaryPassword);
  } catch(error) {
    alert('Password reset failed: ' + error.message);
  }
}

function assignmentDeviceRows(user, assignments){
  const selected = new Set((assignments.assignedList || []).map(function(device){ return String(device.id); }));
  const byId = new Map();
  (assignments.assignedList || []).concat(assignments.unassignedList || []).forEach(function(device){
    if(device && device.id) byId.set(String(device.id), device);
  });
  const devices = Array.from(byId.values());
  if(!devices.length) return '<p style="margin:0;color:#64748b;font-size:13px;">No vendor devices are available to assign.</p>';
  return devices.map(function(device){
    const id = String(device.id || '');
    const label = device.name || device.deviceName || device.serial || device.deviceSerialNum || id;
    return '<label style="display:flex;align-items:center;gap:10px;padding:10px 12px;border-bottom:1px solid #334155;">' +
      '<input type="checkbox" data-device-id="' + clientEscape(id) + '"' + (selected.has(id) ? ' checked' : '') + ' style="width:16px;height:16px;" />' +
      '<span style="color:#e2e8f0;font-size:13px;font-weight:600;">' + clientEscape(label) + '</span>' +
    '</label>';
  }).join('');
}

async function openUserAssignmentModal(userRef){
  const user = userRecords.find(function(item){ return String(item.id) === String(userRef); });
  if(!user || !user.id){
    alert('This user is not linked to a BSF account and cannot be assigned devices here.');
    return;
  }
  if(!window.BSF_API || typeof window.BSF_API.getUserAssignments !== 'function'){
    alert('Device assignment API is unavailable');
    return;
  }
  let assignments;
  try { assignments = await window.BSF_API.getUserAssignments(user.id); }
  catch(error){ alert('Unable to load device assignments: ' + error.message); return; }
  if(window.BSF_LOAD_DIRECTORY_DATA) await window.BSF_LOAD_DIRECTORY_DATA();
  const page = document.getElementById('page-content');
  if(page) renderUsers(page);
  let modal = document.getElementById('user-assignment-modal');
  if(!modal){ modal = document.createElement('div'); modal.id='user-assignment-modal'; document.body.appendChild(modal); }
  modal.dataset.userId = user.id;
  modal.innerHTML = '<div style="position:fixed;inset:0;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;z-index:9999;padding:20px;">' +
    '<div style="width:min(620px,100%);max-height:92vh;overflow:auto;background:#1e293b;border:1px solid #334155;border-radius:12px;padding:24px;box-shadow:0 25px 50px -12px rgba(0,0,0,.5);">' +
      '<h3 style="margin:0 0 6px;color:#f8fafc;font-size:18px;">Assign Devices</h3>' +
      '<p style="margin:0 0 16px;color:#94a3b8;font-size:13px;">' + clientEscape(user.username || user.name || '') + '</p>' +
      '<p style="margin:0 0 14px;color:#f59e0b;font-size:12px;">The checked devices are the complete final assignment. Unchecking a device removes its previous assignment.</p>' +
      '<div style="background:#0f172a;border:1px solid #334155;border-radius:8px;overflow:hidden;">' + assignmentDeviceRows(user, assignments) + '</div>' +
      '<div style="display:flex;justify-content:flex-end;gap:10px;margin-top:20px;"><button onclick="closeUserAssignmentModal()" style="padding:9px 18px;background:#334155;border:none;border-radius:8px;color:#e2e8f0;font-size:13px;cursor:pointer;">Cancel</button><button onclick="saveUserAssignments()" style="padding:9px 18px;background:#10b981;border:none;border-radius:8px;color:#fff;font-size:13px;font-weight:600;cursor:pointer;">Save Assignments</button></div>' +
    '</div></div>';
}

function closeUserAssignmentModal(){
  const modal=document.getElementById('user-assignment-modal');
  if(modal) modal.remove();
}

async function saveUserAssignments(){
  const modal=document.getElementById('user-assignment-modal');
  if(!modal) return;
  const deviceIds=Array.from(modal.querySelectorAll('input[type=checkbox]:checked')).map(function(input){
    return Number(input.dataset.deviceId);
  }).filter(function(id){ return Number.isInteger(id) && id > 0; });
  try {
    await window.BSF_API.setUserAssignments(modal.dataset.userId, deviceIds);
    closeUserAssignmentModal();
    if(window.BSF_LOAD_DIRECTORY_DATA) await window.BSF_LOAD_DIRECTORY_DATA();
    const page = document.getElementById('page-content');
    if(page) renderUsers(page);
    alert('Device assignments updated');
  } catch(error) {
    alert('Assignment failed: ' + error.message);
  }
}
