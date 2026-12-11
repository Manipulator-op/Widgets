const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('islandAPI', {
  setIgnoreMouse: (ignore) => ipcRenderer.send('island-ignore-mouse', ignore)
});