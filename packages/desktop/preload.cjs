const { contextBridge, ipcRenderer } = require('electron');
const pkg = require('./package.json');

contextBridge.exposeInMainWorld('canopyDesktop', {
  isDesktop: true,
  appVersion: pkg.version || '0.1.0',
  startLanHost: (port) => ipcRenderer.invoke('canopy:startLanHost', port),
  stopLanHost: () => ipcRenderer.invoke('canopy:stopLanHost'),
  getLanHostStatus: () => ipcRenderer.invoke('canopy:getLanHostStatus'),
  openExternal: (url) => ipcRenderer.invoke('canopy:openExternal', url),
});
