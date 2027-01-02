const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hdzDesktop', {
  switchAccount: (id) => ipcRenderer.invoke('account:switch', id),
  openAccount: (id) => ipcRenderer.invoke('account:open', id),
  getVersion: () => ipcRenderer.invoke('app:version')
});
