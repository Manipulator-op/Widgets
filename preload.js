const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('islandAPI', {
  setIgnoreMouse: (ignore) => ipcRenderer.send('island-ignore-mouse', ignore)
});

contextBridge.exposeInMainWorld('widgetAPI', {
  pickPhotoFolder: () => ipcRenderer.invoke('pick-photo-folder'),
  getPhotos: () => ipcRenderer.invoke('get-photos'),
  getCity: () => ipcRenderer.invoke('get-city'),
  saveCity: (city) => ipcRenderer.invoke('save-city', city)
});