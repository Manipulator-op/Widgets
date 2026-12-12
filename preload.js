const { contextBridge, ipcRenderer } = require('electron');

function applyGlassTheme(theme) {
  if (!theme || document.body?.dataset?.keepDark === 'true') return;
  let styleEl = document.getElementById('live-glass-theme');
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'live-glass-theme';
    document.head.appendChild(styleEl);
  }
  const { h, s, l, a } = theme;
  styleEl.textContent = `
    .widget, .card, .panel, .frame {
      background: hsla(${h}, ${s}%, ${l}%, ${a}) !important;
      border-color: hsla(${h}, ${Math.min(100, s + 20)}%, 78%, ${Math.min(0.65, a + 0.16)}) !important;
    }
  `;
}

window.addEventListener('DOMContentLoaded', () => {
  const hideScroll = document.createElement('style');
  hideScroll.textContent = '::-webkit-scrollbar { display: none !important; }';
  document.head.appendChild(hideScroll);

  ipcRenderer.invoke('get-dashboard-state').then((state) => {
    if (state && state.theme) applyGlassTheme(state.theme);
  });
});

ipcRenderer.on('theme-update', (_e, theme) => applyGlassTheme(theme));

contextBridge.exposeInMainWorld('islandAPI', {
  setIgnoreMouse: (ignore) => ipcRenderer.send('island-ignore-mouse', ignore)
});

contextBridge.exposeInMainWorld('widgetAPI', {
  openDashboard: () => ipcRenderer.send('open-dashboard'),
  getDashboardState: () => ipcRenderer.invoke('get-dashboard-state'),
  setWidgetEnabled: (key, enabled) => ipcRenderer.send('set-widget-enabled', key, enabled),
  saveTheme: (theme) => ipcRenderer.send('save-theme', theme),
  saveIslandPref: (key, val) => ipcRenderer.send('save-island-pref', key, val),
  onIslandPrefs: (cb) => ipcRenderer.on('island-prefs', (_e, data) => cb(data)),
  onDeviceStatus: (cb) => ipcRenderer.on('device-status', (_e, data) => cb(data)),
  getVolBrightness: () => ipcRenderer.invoke('get-vol-brightness'),
  setVolume: (val) => ipcRenderer.send('set-volume', val),
  setBrightness: (val) => ipcRenderer.send('set-brightness', val),

  // Photos
  pickPhotoFolder: () => ipcRenderer.invoke('pick-photo-folder'),
  getPhotoSettings: () => ipcRenderer.invoke('get-photo-settings'),
  savePhotoInterval: (sec) => ipcRenderer.send('save-photo-interval', sec),
  onPhotosUpdate: (cb) => ipcRenderer.on('photos-update', (_e, data) => cb(data)),

  // Weather
  getCity: () => ipcRenderer.invoke('get-city'),
  saveCity: (city) => ipcRenderer.invoke('save-city', city),

  // System Monitor
  getSysmonOrder: () => ipcRenderer.invoke('get-sysmon-order'),
  saveSysmonOrder: (order) => ipcRenderer.invoke('save-sysmon-order', order),
  resizeSysmon: (height) => ipcRenderer.send('resize-sysmon', height),
  onSysStats: (cb) => ipcRenderer.on('sys-stats', (_e, data) => cb(data)),

  // Music
  pickMusicFolder: () => ipcRenderer.invoke('pick-music-folder'),
  getMusicTracks: () => ipcRenderer.invoke('get-music-tracks'),
  onMusicUpdate: (cb) => ipcRenderer.on('music-update', (_e, data) => cb(data)),
  mediaControl: (cmd) => ipcRenderer.send('media-control', cmd),
  updateIslandMedia: (data) => ipcRenderer.send('update-island-media', data),
  onMediaUpdate: (cb) => ipcRenderer.on('media-update', (_e, data) => cb(data)),

  // Google Calendar & Tasks
  getGoogleStatus: () => ipcRenderer.invoke('get-google-status'),
  googleSignIn: () => ipcRenderer.invoke('google-sign-in'),
  googleSignOut: () => ipcRenderer.invoke('google-sign-out'),
  onGoogleAuthChanged: (cb) => ipcRenderer.on('google-auth-changed', () => cb()),
  getCalendarEvents: () => ipcRenderer.invoke('get-calendar-events'),
  getTasks: (listId) => ipcRenderer.invoke('get-tasks', listId),
  completeTask: (listId, taskId) => ipcRenderer.invoke('complete-task', listId, taskId),
  addTask: (listId, title) => ipcRenderer.invoke('add-task', listId, title)
});