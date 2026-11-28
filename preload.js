const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  minimize: () => ipcRenderer.send('window-minimize'),
  maximize: () => ipcRenderer.send('window-maximize'),
  close: () => ipcRenderer.send('window-close'),
  isMaximized: () => ipcRenderer.invoke('is-maximized'),
  onMaximizedChange: (cb) => {
    if (typeof cb === 'function') {
      ipcRenderer.on('window-maximized-changed', (_, isMax) => cb(isMax));
    }
  },
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
  installUpdate: () => ipcRenderer.send('install-update'),
  onUpdateStatus: (cb) => {
    if (typeof cb === 'function') {
      ipcRenderer.on('update-status', (_, data) => cb(data));
    }
  }
});
