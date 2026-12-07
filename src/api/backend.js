import { createHttpClient } from './http.js';

export function createBackendApi(options = {}) {
  const http = options.http || createHttpClient({
    baseUrl: options.baseUrl,
    timeoutMs: options.timeoutMs || 15000,
    getToken: options.getToken
  });

  return {
    health() { return http.get('/health'); },
    login(data) { return http.post('/auth/login', data); },
    logout() { return http.post('/auth/logout', {}); },
    getSession() { return http.get('/auth/me'); },
    refreshSession() { return http.post('/auth/refresh', {}); },
    getProfile() { return http.get('/auth/profile'); },
    changePassword(data) { return http.post('/auth/change-password', data); },
    uploadAccountAvatar(data) { return http.post('/account/avatar', data, { timeoutMs: 120000 }); },
    deleteAccountAvatar() { return http.delete('/account/avatar'); },

    getClients(params) { return http.get('/clients', params); },
    createClient(data) { return http.post('/clients', data); },
    updateClient(id, data) { return http.put('/clients/' + encodeURIComponent(id), data); },
    deleteClient(id) { return http.delete('/clients/' + encodeURIComponent(id)); },

    getMachines(params) { return http.get('/machines', params); },
    getVendorDevices(params) { return http.get('/vendor-devices', params); },
    getVendorHistory(params) { return http.get('/vendor-devices/history', params); },
    assignVendorDevice(deviceId, clientId) { return http.put('/vendor-devices/assignment', { deviceId, clientId: clientId || null }); },
    getMachineMetrics(id, params) { return http.get('/machines/' + encodeURIComponent(id) + '/metrics', params); },
    updateMachine(id, data) { return http.put('/machines/' + encodeURIComponent(id), data); },
    deactivateMachine(id) { return http.post('/machines/' + encodeURIComponent(id) + '/deactivate'); },
    reactivateMachine(id) { return http.post('/machines/' + encodeURIComponent(id) + '/reactivate'); },
    restartMachine(id) { return http.post('/devices/' + encodeURIComponent(id) + '/restart'); },
    getLocations(params) { return http.get('/locations', params); },
    getGraphs(params) { return http.get('/graphs', params); },
    getFoodWaste(params) { return http.get('/graphs/food-waste', params); },
    getEnvironmentTemperature(params) { return http.get('/environment-temperature', params); },
    getVendorTemplates(params) { return http.get('/vendor-templates', params); },
    getVendorDailyStats(params) { return http.get('/vendor-daily-stats', params); },
    getDeviceData(params) { return http.get('/device-data', params); },
    getRawData(params) { return http.get('/device-data', params); },
    getRawSamples(params) { return http.get('/raw-data-samples', params); },
    getReports(params) { return http.get('/reports', params); },
    downloadDeviceExport(params) { return http.download('/exports/device-data', params); },
    downloadAlarmExport(params) { return http.download('/exports/alarms', params); },

    getAlerts(params) { return http.get('/alerts', params); },
    getNotifications(params) { return http.get('/notifications', params); },
    markNotificationRead(id) { return http.put('/notifications/' + encodeURIComponent(id) + '/read'); },
    markAllNotificationsRead() { return http.put('/notifications/read-all'); },
    saveAlertThresholds(data) { return http.put('/alerts/thresholds', data); },
    sendAlertNotification(data) { return http.post('/notifications/alert', data); },
    sendWhatsAppNotification(data) { return http.post('/notifications/whatsapp', data); },

    getUsers(params) { return http.get('/users', params); },
    getVendorUsers(params) { return http.get('/vendor-users', params); },
    deleteVendorUser(id) { return http.delete('/vendor-users?vendorUserId=' + encodeURIComponent(id)); },
    resetVendorUserPassword(vendorUserId) { return http.post('/vendor-users/reset-password', { vendorUserId }); },
    getUserAssignments(id) { return http.get('/vendor-users/assignments', { userId: id }); },
    setUserAssignments(id, deviceIds) { return http.put('/vendor-users/assignments', { userId: id, deviceId: deviceIds }); },
    createUser(data) { return http.post('/users', data); },
    updateUser(id, data) { return http.put('/users/' + encodeURIComponent(id), data); },
    deleteUser(id) { return http.delete('/users/' + encodeURIComponent(id)); },
    getRoles(params) { return http.get('/roles', params); },
    createRole(data) { return http.post('/roles', data); },
    updateRole(id, data) { return http.put('/roles/' + encodeURIComponent(id), data); },
    deleteRole(id) { return http.delete('/roles/' + encodeURIComponent(id)); },

    getSystemSettings(params) { return http.get('/settings', params); },
    saveSystemSettings(data) { return http.put('/settings', data); },
    saveGhgConfiguration(data) { return http.put('/settings/ghg', data); },
    getLogs(params) { return http.get('/logs', params); },
    getDataSources(params) { return http.get('/data-sources', params); },
    getAccount() { return http.get('/account'); },
    updateAccount(data) { return http.put('/account', data); }
  };
}
