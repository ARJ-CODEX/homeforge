/* HomeForge preload — A.R.J. Exposes one narrow, purpose-built function only. */
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('homeforgeDesktop', {
  version: () => ipcRenderer.invoke('homeforge:version')
});
