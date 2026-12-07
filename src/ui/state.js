let currentRole = 'admin';
let currentPage = 'machines';
let currentUsername = '';
let currentClient = '';
let currentMachineId = '';
let machineFilters = { client: '', device: '' };
let locationFilters = { client: '', status: '', search: '' };
let rawDataFilters = { client: '', device: '', start: '', end: '' };
let rawDataPage = 1;
const RAW_DATA_PAGE_SIZE = 30;
let alertFilters = { client: '', machine: '' };
let apiFilters = { client: '', machine: '' };
let machineThresholds = {};
let alertNotifications = [];
const GOOGLE_MAPS_API_KEY = '';
let locationsMap = null;
let locationsMarkers = [];
let googleMapsLoading = null;

function bsfEscapeHtml(value){
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function bsfReplaceSelectOptions(select, items){
  if(!select) return;
  const fragment = document.createDocumentFragment();
  (items || []).forEach(function(item){
    const option = document.createElement('option');
    const value = item && typeof item === 'object' ? item.value : item;
    const label = item && typeof item === 'object' ? item.label : item;
    option.value = String(value === null || value === undefined ? '' : value);
    option.textContent = String(label === null || label === undefined ? value ?? '' : label);
    option.selected = !!(item && typeof item === 'object' && item.selected);
    fragment.appendChild(option);
  });
  select.replaceChildren(fragment);
}

function bsfSpreadsheetSafeText(value){
  const text = String(value === null || value === undefined ? '' : value);
  if(typeof value === 'string' && /^[\t\r\n ]*[=+\-@]/.test(text)) return "'" + text;
  return text;
}

function bsfSafeImageUrl(value){
  const raw = String(value === null || value === undefined ? '' : value).trim();
  if(!raw) return '';
  if(/^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(raw)) return raw;
  try {
    const url = new URL(raw, window.location.origin);
    const localHost = url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '[::1]';
    if(url.protocol === 'https:' || (localHost && url.protocol === 'http:')) return url.href;
  } catch(error) {}
  return '';
}

function bsfAvatarImageUrl(value){
  const safe = bsfSafeImageUrl(value);
  if(!safe) return '';
  if(/^data:image\//i.test(safe)) return safe;
  let hash = 0;
  for(let index = 0; index < safe.length; index += 1){
    hash = (hash * 31 + safe.charCodeAt(index)) | 0;
  }
  return '/api/v1/account/avatar/image?v=' + (hash >>> 0).toString(36);
}

function isClientScopedRole(){
  return currentRole === 'user';
}

function isUserRole(){
  return currentRole === 'user';
}

function isMasterAdminRole(){
  return currentRole === 'admin';
}

function currentUserHasMachineAssignment(){
  if(currentRole !== 'user') return true;
  const profile = window.BSF_USER_PROFILE || window.BSF_CURRENT_USER || {};
  return Boolean((Array.isArray(profile.machineIds) && profile.machineIds.length) || profile.machineId || profile.deviceId);
}

function currentUserMachineIds(){
  if(currentRole !== 'user') return [];
  const profile = window.BSF_USER_PROFILE || window.BSF_CURRENT_USER || {};
  const ids = Array.isArray(profile.machineIds) ? profile.machineIds.map(String) : [];
  if(!ids.length && (profile.machineId || profile.deviceId)) ids.push(String(profile.machineId || profile.deviceId));
  if(!ids.length && typeof userRecords !== 'undefined' && Array.isArray(userRecords)){
    const record = userRecords.find(function(user){ return user.username === currentUsername || user.email === currentUsername; });
    if(record && Array.isArray(record.machineIds)) record.machineIds.forEach(function(id){ ids.push(String(id)); });
  }
  return Array.from(new Set(ids));
}

function resolveClientForCurrentUser(){
  const profile = window.BSF_USER_PROFILE || window.BSF_CURRENT_USER || {};
  if(profile.client) return profile.client;
  if(profile.clientId){
    const matched = devices.find(function(device){ return String(device.clientId || '') === String(profile.clientId); });
    if(matched) return matched.client;
    return profile.clientId;
  }
  if(window.BSF_CURRENT_CLIENT) return window.BSF_CURRENT_CLIENT;
  if(typeof userRecords !== 'undefined' && Array.isArray(userRecords)){
    const record = userRecords.find(function(user){ return user.username === currentUsername || user.email === currentUsername; });
    if(record && record.client) return record.client;
  }
  const assigned = devices.find(function(device){ return device.client && device.client !== 'Unassigned'; });
  return assigned ? assigned.client : 'Unassigned';
}

function refreshClientScope(){
  if(!isClientScopedRole()){ currentClient = ''; return ''; }
  currentClient = resolveClientForCurrentUser();
  return currentClient;
}

function resolveMachineForCurrentUser(){
  if(currentRole !== 'user') return '';
  const profile = window.BSF_USER_PROFILE || window.BSF_CURRENT_USER || {};
  const assigned = currentUserMachineIds();
  if(assigned.length > 1) return '';
  const direct = assigned[0] || window.BSF_CURRENT_MACHINE_ID;
  if(direct) return direct;
  if(typeof userRecords !== 'undefined' && Array.isArray(userRecords)){
    const record = userRecords.find(function(user){ return user.username === currentUsername || user.email === currentUsername; });
    if(record && record.machineId) return record.machineId;
  }
  const clientDevices = devices.filter(function(device){ return (device.client || 'Unassigned') === currentClient; });
  return clientDevices.length ? clientDevices[0].id : '';
}

function refreshMachineScope(){
  if(currentRole !== 'user'){ currentMachineId = ''; return ''; }
  currentMachineId = resolveMachineForCurrentUser();
  return currentMachineId;
}

function scopedClientNames(){
  refreshClientScope();
  const names = new Set(devices.map(function(device){ return device.client || 'Unassigned'; }));
  if(typeof clientRecords !== 'undefined' && Array.isArray(clientRecords)){
    clientRecords.forEach(function(client){
      if(client.name) names.add(client.name);
    });
  }
  const list = Array.from(names);
  return isClientScopedRole() ? list.filter(function(name){ return name === currentClient; }) : list;
}

function scopedDevices(){
  const client = refreshClientScope();
  const machineIds = currentUserMachineIds();
  let list = devices.slice();
  if(currentRole !== 'user' && isClientScopedRole()) list = list.filter(function(device){ return (device.client || 'Unassigned') === client; });
  if(currentRole === 'user' && machineIds.length){
    list = list.filter(function(device){
      return machineIds.indexOf(String(device.id)) >= 0 || machineIds.indexOf(String(device.backendId || '')) >= 0;
    });
  }
  return list;
}

function applyClientScopeToState(){
  if(currentRole === 'client-admin'){
    machineFilters.client = ''; machineFilters.device = '';
    locationFilters.client = '';
    rawDataFilters.client = ''; rawDataFilters.device = '';
    alertFilters.client = ''; alertFilters.machine = '';
    apiFilters.client = ''; apiFilters.machine = '';
    if(typeof graphFilters !== 'undefined'){ graphFilters.client = ''; graphFilters.machine = ''; }
    if(typeof reportFilters !== 'undefined'){ reportFilters.client = ''; reportFilters.device = ''; }
    return;
  }
  const machineIds = currentUserMachineIds();
  const client = machineIds.length === 1 ? refreshClientScope() : '';
  if(!isClientScopedRole()) return;
  const machineId = refreshMachineScope();
  machineFilters.client = client; machineFilters.device = machineId;
  locationFilters.client = client;
  rawDataFilters.client = client; rawDataFilters.device = machineId;
  alertFilters.client = client; alertFilters.machine = machineId;
  apiFilters.client = client; apiFilters.machine = machineId;
  if(typeof graphFilters !== 'undefined'){ graphFilters.client = client; graphFilters.machine = machineId; }
  if(typeof reportFilters !== 'undefined'){ reportFilters.client = client; reportFilters.device = machineId; }
}

function clientScopeName(){
  const client = refreshClientScope() || 'Unassigned';
  return String(client).replace(/[&<>"']/g, function(ch){
    return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch];
  });
}

function clientScopeBadge(){
  if(!isClientScopedRole()) return '';
  return '<div style="display:flex;align-items:center;gap:10px;padding:10px 14px;background:#0f172a;border:1px solid #334155;border-left:3px solid #10b981;border-radius:8px;color:#e2e8f0;font-size:13px;min-width:210px;"><span style="color:#94a3b8;font-weight:600;">Current Client</span><strong style="color:#10b981;">' + bsfEscapeHtml(clientScopeName()) + '</strong></div>';
}

const navItems = {
  admin: [
    {id:'machines',label:'Machines',icon:'⚙️'},
    {id:'locations',label:'Locations',icon:'📍'},
    {id:'graphs',label:'Graphs',icon:'📊'},
    {id:'raw-data',label:'Raw Data',icon:'📋'},
    {id:'reports',label:'Report Generation',icon:'📄'},
    {id:'clients',label:'Clients',icon:'🏢'},
    {id:'users',label:'Users',icon:'👥'},
    {id:'alerts',label:'Alerts',icon:'🚨'},
    {id:'system',label:'System Settings',icon:'🔧'},
    {id:'logs',label:'Logs',icon:'📝'},
    {id:'api',label:'API / Data Sources',icon:'🔌'}
  ],
  'client-admin': [
    {id:'machines',label:'Machines',icon:'⚙️'},
    {id:'locations',label:'Locations',icon:'📍'},
    {id:'graphs',label:'Graphs',icon:'📊'},
    {id:'raw-data',label:'Raw Data',icon:'📋'},
    {id:'reports',label:'Report Generation',icon:'📄'},
    {id:'users',label:'Users',icon:'👥'}
  ],
  user: [
    {id:'machines',label:'Machines',icon:'⚙️'},
    {id:'locations',label:'Locations',icon:'📍'},
    {id:'graphs',label:'Graphs',icon:'📊'},
    {id:'raw-data',label:'Raw Data',icon:'📋'},
    {id:'reports',label:'Report Generation',icon:'📄'}
  ]
};

function navItemsForCurrentRole(){
  if(currentRole === 'user' && !currentUserHasMachineAssignment()){
    return [{id:'account',label:'Account',icon:'👤'}];
  }
  return navItems[currentRole] || [];
}
