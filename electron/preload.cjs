const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('claudeWidgetDesktop', {
  isElectron: true,
  updateTray(payload) {
    ipcRenderer.send('claude-widget:update-tray', payload);
  },
  toggleFlyout() {
    ipcRenderer.send('claude-widget:toggle-flyout');
  },
  openLogger() {
    ipcRenderer.send('claude-widget:open-logger');
  },
  openLicenses() {
    ipcRenderer.send('claude-widget:open-licenses');
  },
  openWebsite() {
    ipcRenderer.send('claude-widget:open-website');
  },
  showNotification(payload) {
    ipcRenderer.send('claude-widget:show-notification', payload);
  },
  hideFlyout() {
    ipcRenderer.send('claude-widget:hide-flyout');
  },
  setFlyoutHeight(height) {
    ipcRenderer.send('claude-widget:set-flyout-height', height);
  },
  showWidgetContextMenu() {
    ipcRenderer.send('claude-widget:show-widget-menu');
  },
  windowAction(action) {
    ipcRenderer.send('claude-widget:window-action', action);
  },
  readLocalLogs() {
    return ipcRenderer.invoke('claude-widget:read-local-logs');
  },
  getAuthStatus() {
    return ipcRenderer.invoke('claude-widget:get-auth-status');
  },
  connectClaudeAccount() {
    return ipcRenderer.invoke('claude-widget:connect-claude-account');
  },
  disconnectClaudeAccount() {
    return ipcRenderer.invoke('claude-widget:disconnect-claude-account');
  },
  fetchAccountUsage() {
    return ipcRenderer.invoke('claude-widget:fetch-account-usage');
  },
  onCommand(callback) {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('claude-widget:command', listener);
    return () => ipcRenderer.removeListener('claude-widget:command', listener);
  },
});
