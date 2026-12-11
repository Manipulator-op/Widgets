const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('islandAPI', {
  setIgnoreMouse: (ignore) => ipcRenderer.send('island-ignore-mouse', ignore)
});

contextBridge.exposeInMainWorld('widgetAPI', {
  // Photos & Weather
  pickPhotoFolder: () => ipcRenderer.invoke('pick-photo-folder'),
  getPhotos: () => ipcRenderer.invoke('get-photos'),
  getCity: () => ipcRenderer.invoke('get-city'),
  saveCity: (city) => ipcRenderer.invoke('save-city', city),

  // System Monitor
  getSysmonOrder: () => ipcRenderer.invoke('get-sysmon-order'),
  saveSysmonOrder: (order) => ipcRenderer.invoke('save-sysmon-order', order),
  resizeSysmon: (height) => ipcRenderer.send('resize-sysmon', height),
  onSysStats: (cb) => ipcRenderer.on('sys-stats', (_e, data) => cb(data)),

  // Music & Dynamic Island
  pickMusicFolder: () => ipcRenderer.invoke('pick-music-folder'),
  getMusicTracks: () => ipcRenderer.invoke('get-music-tracks'),
  mediaControl: (cmd) => ipcRenderer.send('media-control', cmd),
  updateIslandMedia: (data) => ipcRenderer.send('update-island-media', data),
  onMediaUpdate: (cb) => ipcRenderer.on('media-update', (_e, data) => cb(data)),

  // Google Calendar & Tasks
  googleSignIn: () => ipcRenderer.invoke('google-sign-in'),
  getCalendarEvents: () => ipcRenderer.invoke('get-calendar-events'),
  getTasks: () => ipcRenderer.invoke('get-tasks'),
  completeTask: (listId, taskId) => ipcRenderer.invoke('complete-task', listId, taskId),
  addTask: (listId, title) => ipcRenderer.invoke('add-task', listId, title)
});