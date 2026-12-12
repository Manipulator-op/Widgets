const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { pathToFileURL } = require('url');
const si = require('systeminformation');
const googleAuth = require('./google-auth');
const { app, BrowserWindow, Tray, Menu, nativeImage, screen, ipcMain, dialog } = require('electron');

const windows = {};
let dashboardWindow = null;
let tray = null;
let mediaProc = null;

function getConfigPath() {
  return path.join(app.getPath('userData'), 'config.json');
}

function loadConfig() {
  const defaults = {
    photoFolder: null,
    photoInterval: 10,
    musicFolder: null,
    city: 'Bhopal',
    sysmonOrder: null,
    theme: { h: 222, s: 30, l: 12, a: 0.55 },
    enabledWidgets: {
      island: true, clock: true, weather: true, photos: true,
      sysmon: true, music: true, calendar: true, tasks: true
    },
    islandPrefs: {
      showVolume: true, showBrightness: true, showBattery: true,
      showConnectivity: true, showCalendar: true, showTimer: true
    }
  };
  try {
    const saved = JSON.parse(fs.readFileSync(getConfigPath(), 'utf8'));
    return {
      ...defaults,
      ...saved,
      theme: { ...defaults.theme, ...(saved.theme || {}) },
      enabledWidgets: { ...defaults.enabledWidgets, ...(saved.enabledWidgets || {}) },
      islandPrefs: { ...defaults.islandPrefs, ...(saved.islandPrefs || {}) }
    };
  } catch {
    return defaults;
  }
}

function saveConfig(partial) {
  const updated = { ...loadConfig(), ...partial };
  fs.writeFileSync(getConfigPath(), JSON.stringify(updated, null, 2));
  return updated;
}

function readFiles(folderPath, exts) {
  if (!folderPath || !fs.existsSync(folderPath)) return [];
  const allowed = new Set(exts);
  return fs
    .readdirSync(folderPath)
    .filter((f) => allowed.has(path.extname(f).toLowerCase()))
    .map((f) => ({ name: path.parse(f).name, url: pathToFileURL(path.join(folderPath, f)).href }));
}

function getUnpackedScript(filename) {
  return path.join(__dirname.replace('app.asar', 'app.asar.unpacked'), filename);
}

function createTrayIcon() {
  const size = 16;
  const buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      if (Math.hypot(x - 7.5, y - 7.5) <= 6.5) {
        buf[idx] = 255; buf[idx + 1] = 200; buf[idx + 2] = 60; buf[idx + 3] = 255;
      }
    }
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}

function createWidgetWindow({ width, height, x, y, file, resizable = false, minWidth, minHeight, show = true }) {
  const win = new BrowserWindow({
    width, height, x, y, minWidth, minHeight, show,
    transparent: true, frame: false, resizable, skipTaskbar: true, hasShadow: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), nodeIntegration: false, contextIsolation: true }
  });
  win.loadFile(file);
  return win;
}

function createDynamicIsland(show) {
  const { bounds } = screen.getPrimaryDisplay();
  const windowWidth = 500;
  const windowHeight = 330;

  const win = new BrowserWindow({
    width: windowWidth, height: windowHeight, show,
    x: Math.round(bounds.x + (bounds.width - windowWidth) / 2),
    y: bounds.y,
    transparent: true, frame: false, resizable: false, movable: false,
    skipTaskbar: true, hasShadow: false, alwaysOnTop: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), nodeIntegration: false, contextIsolation: true }
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(true, { forward: true });
  win.loadFile('island.html');
  return win;
}

function openDashboard() {
  if (dashboardWindow && !dashboardWindow.isDestroyed()) {
    dashboardWindow.show();
    dashboardWindow.focus();
    return;
  }
  dashboardWindow = new BrowserWindow({
    width: 720, height: 540, resizable: false, autoHideMenuBar: true,
    backgroundColor: '#0d1017',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), nodeIntegration: false, contextIsolation: true }
  });
  dashboardWindow.loadFile('dashboard.html');
  dashboardWindow.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      dashboardWindow.hide();
    }
  });
}

function startMediaBridge() {
  mediaProc = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', getUnpackedScript('media-bridge.ps1')], {
    windowsHide: true
  });
  let buffer = '';
  mediaProc.stdout.on('data', (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const data = JSON.parse(line);
        if (windows.music && !windows.music.isDestroyed()) windows.music.webContents.send('media-update', data);
        if (windows.island && !windows.island.isDestroyed()) windows.island.webContents.send('media-update', data);
      } catch {}
    }
  });
  setInterval(() => {
    if (mediaProc && mediaProc.stdin.writable) mediaProc.stdin.write('poll\n');
  }, 2500);
}

function startDeviceStatusLoop() {
  async function pollDevice() {
    if (!windows.island || windows.island.isDestroyed() || !windows.island.isVisible()) return;
    try {
      const [bat, wifiList, btList] = await Promise.all([
        si.battery(),
        si.wifiConnections().catch(() => []),
        si.bluetoothDevices().catch(() => [])
      ]);
      const wifiName = wifiList?.[0]?.ssid || 'Connected';
      const connectedBt = (btList || []).filter((d) => d.connected);
      windows.island.webContents.send('device-status', {
        hasBattery: Boolean(bat && bat.hasBattery),
        battery: bat ? Math.round(bat.percent) : 0,
        charging: Boolean(bat && bat.isCharging),
        wifi: wifiName.slice(0, 14),
        btCount: connectedBt.length,
        btNames: connectedBt.map((d) => d.name).filter(Boolean).slice(0, 1).join('')
      });
    } catch {}
  }
  setTimeout(pollDevice, 2000);
  setInterval(pollDevice, 15000);
}

let prevCpu = os.cpus();
function getFastCpuPercent() {
  const curr = os.cpus();
  let idleDiff = 0, totalDiff = 0;
  for (let i = 0; i < curr.length; i++) {
    const p = prevCpu[i].times, c = curr[i].times;
    const pTotal = p.user + p.nice + p.sys + p.idle + p.irq;
    const cTotal = c.user + c.nice + c.sys + c.idle + c.irq;
    idleDiff += c.idle - p.idle;
    totalDiff += cTotal - pTotal;
  }
  prevCpu = curr;
  return totalDiff > 0 ? Math.round((1 - idleDiff / totalDiff) * 100) : 0;
}

function startSysmonLoop() {
  let cachedDiskPct = 0, cachedGpu = { text: 'Active', pct: 0 }, cachedNpu = 'N/A';

  async function refreshSlowStats() {
    try {
      const [disks, gfx] = await Promise.all([si.fsSize(), si.graphics()]);
      const mainDisk = disks.find((d) => d.mount.startsWith('C')) || disks[0];
      cachedDiskPct = mainDisk ? Math.round(mainDisk.use || 0) : 0;
      const gpuCtrl = (gfx.controllers || []).find((c) => typeof c.utilizationGpu === 'number') || gfx.controllers[0];
      const gpuPct = gpuCtrl && typeof gpuCtrl.utilizationGpu === 'number' ? Math.round(gpuCtrl.utilizationGpu) : 0;
      cachedGpu = {
        text: typeof gpuCtrl?.utilizationGpu === 'number' ? `${gpuPct}%` : (gpuCtrl?.model?.slice(0, 14) || 'Active'),
        pct: gpuPct
      };
      cachedNpu = (gfx.controllers || []).some((c) => /npu|neural/i.test(c.model || '')) ? 'Active' : 'N/A';
    } catch {}
  }
  refreshSlowStats();
  setInterval(refreshSlowStats, 60000);

  setInterval(async () => {
    if (!windows.sysmon || windows.sysmon.isDestroyed() || !windows.sysmon.isVisible()) return;
    try {
      const cpuPct = getFastCpuPercent();
      const totalMem = os.totalmem(), usedMem = totalMem - os.freemem();
      const ramPct = Math.round((usedMem / totalMem) * 100);
      const net = await si.networkStats();
      const totalBps = (net || []).reduce((acc, n) => acc + (n.rx_sec || 0) + (n.tx_sec || 0), 0);
      const wifiText = totalBps > 1024 * 1024 ? `${(totalBps / 1048576).toFixed(1)} MB/s` : `${Math.round(totalBps / 1024)} KB/s`;

      windows.sysmon.webContents.send('sys-stats', {
        cpu:  { label: 'CPU',  value: `${cpuPct}%`, pct: cpuPct },
        gpu:  { label: 'GPU',  value: cachedGpu.text, pct: cachedGpu.pct },
        ram:  { label: 'RAM',  value: `${(usedMem / 1e9).toFixed(1)}/${(totalMem / 1e9).toFixed(0)} GB (${ramPct}%)`, pct: ramPct },
        wifi: { label: 'WiFi', value: wifiText, pct: Math.min(100, Math.round((totalBps / 10485760) * 100)) },
        disk: { label: 'Disk', value: `${cachedDiskPct}%`, pct: cachedDiskPct },
        npu:  { label: 'NPU',  value: cachedNpu, pct: 0 }
      });
    } catch {}
  }, 3000);
}

// IPC Handlers
ipcMain.on('open-dashboard', openDashboard);

ipcMain.handle('get-dashboard-state', () => {
  const cfg = loadConfig();
  return {
    theme: cfg.theme,
    enabledWidgets: cfg.enabledWidgets,
    islandPrefs: cfg.islandPrefs,
    photoFolder: cfg.photoFolder,
    photoInterval: cfg.photoInterval || 10,
    musicFolder: cfg.musicFolder,
    googleStatus: googleAuth.getAuthStatus()
  };
});

ipcMain.on('set-widget-enabled', (_e, key, enabled) => {
  const cfg = loadConfig();
  cfg.enabledWidgets[key] = enabled;
  saveConfig({ enabledWidgets: cfg.enabledWidgets });
  const win = windows[key];
  if (win && !win.isDestroyed()) enabled ? win.show() : win.hide();
});

ipcMain.on('save-theme', (_e, theme) => {
  saveConfig({ theme });
  Object.values(windows).forEach((win) => {
    if (win && !win.isDestroyed()) win.webContents.send('theme-update', theme);
  });
});

ipcMain.on('save-island-pref', (_e, key, val) => {
  const cfg = loadConfig();
  cfg.islandPrefs[key] = val;
  saveConfig({ islandPrefs: cfg.islandPrefs });
  if (windows.island && !windows.island.isDestroyed()) {
    windows.island.webContents.send('island-prefs', cfg.islandPrefs);
  }
});

ipcMain.handle('get-vol-brightness', () => new Promise((resolve) => {
  execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', getUnpackedScript('sys-control.ps1'), '-Action', 'get'], { windowsHide: true }, (_err, stdout) => {
    try { resolve(JSON.parse(stdout.trim())); } catch { resolve({ volume: 50, brightness: -1 }); }
  });
}));

ipcMain.on('set-volume', (_e, val) => {
  execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', getUnpackedScript('sys-control.ps1'), '-Action', 'set-volume', '-Value', String(val)], { windowsHide: true });
});

ipcMain.on('set-brightness', (_e, val) => {
  execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', getUnpackedScript('sys-control.ps1'), '-Action', 'set-brightness', '-Value', String(val)], { windowsHide: true });
});

ipcMain.on('island-ignore-mouse', (_e, ignore) => {
  if (windows.island) windows.island.setIgnoreMouseEvents(ignore, { forward: true });
});
ipcMain.on('media-control', (_e, cmd) => {
  if (mediaProc && mediaProc.stdin.writable) mediaProc.stdin.write(`${cmd}\n`);
});
ipcMain.on('update-island-media', (_e, data) => {
  if (windows.island && !windows.island.isDestroyed()) windows.island.webContents.send('media-update', data);
});
ipcMain.on('resize-sysmon', (_e, height) => {
  if (windows.sysmon && !windows.sysmon.isDestroyed()) {
    const [w] = windows.sysmon.getSize();
    windows.sysmon.setSize(w, height);
  }
});

ipcMain.handle('pick-photo-folder', async () => {
  const res = await dialog.showOpenDialog({ properties: ['openDirectory'] });
  if (res.canceled || !res.filePaths.length) return null;
  const folder = res.filePaths[0];
  saveConfig({ photoFolder: folder });
  const photos = readFiles(folder, ['.jpg', '.jpeg', '.png', '.webp', '.gif']).map((x) => x.url);
  if (windows.photos && !windows.photos.isDestroyed()) {
    windows.photos.webContents.send('photos-update', { photos, interval: loadConfig().photoInterval || 10 });
  }
  return { folder, photos };
});

ipcMain.handle('get-photo-settings', () => {
  const cfg = loadConfig();
  return {
    photos: readFiles(cfg.photoFolder, ['.jpg', '.jpeg', '.png', '.webp', '.gif']).map((x) => x.url),
    interval: cfg.photoInterval || 10
  };
});

ipcMain.on('save-photo-interval', (_e, sec) => {
  saveConfig({ photoInterval: sec });
  if (windows.photos && !windows.photos.isDestroyed()) {
    windows.photos.webContents.send('photos-update', { interval: sec });
  }
});

ipcMain.handle('pick-music-folder', async () => {
  const res = await dialog.showOpenDialog({ properties: ['openDirectory'] });
  if (res.canceled || !res.filePaths.length) return null;
  const folder = res.filePaths[0];
  saveConfig({ musicFolder: folder });
  const tracks = readFiles(folder, ['.mp3', '.wav', '.m4a', '.ogg', '.flac']);
  if (windows.music && !windows.music.isDestroyed()) {
    windows.music.webContents.send('music-update', tracks);
  }
  return { folder, tracks };
});

ipcMain.handle('get-music-tracks', () =>
  readFiles(loadConfig().musicFolder, ['.mp3', '.wav', '.m4a', '.ogg', '.flac'])
);

ipcMain.handle('get-city', () => loadConfig().city || 'Bhopal');
ipcMain.handle('save-city', (_e, city) => { saveConfig({ city }); return city; });
ipcMain.handle('get-sysmon-order', () => loadConfig().sysmonOrder);
ipcMain.handle('save-sysmon-order', (_e, sysmonOrder) => { saveConfig({ sysmonOrder }); return sysmonOrder; });

ipcMain.handle('get-google-status', () => googleAuth.getAuthStatus());

ipcMain.handle('google-sign-in', async () => {
  await googleAuth.signIn();
  if (windows.calendar && !windows.calendar.isDestroyed()) windows.calendar.webContents.send('google-auth-changed');
  if (windows.tasks && !windows.tasks.isDestroyed()) windows.tasks.webContents.send('google-auth-changed');
  return true;
});

ipcMain.handle('google-sign-out', () => {
  const status = googleAuth.signOut();
  if (windows.calendar && !windows.calendar.isDestroyed()) windows.calendar.webContents.send('google-auth-changed');
  if (windows.tasks && !windows.tasks.isDestroyed()) windows.tasks.webContents.send('google-auth-changed');
  return status;
});

ipcMain.handle('get-calendar-events', () => googleAuth.getCalendarEvents());
ipcMain.handle('get-tasks', (_e, listId) => googleAuth.getTasks(listId));
ipcMain.handle('complete-task', (_e, listId, taskId) => googleAuth.completeTask(listId, taskId));
ipcMain.handle('add-task', (_e, listId, title) => googleAuth.addTask(listId, title));

function createTray() {
  tray = new Tray(createTrayIcon());
  tray.setToolTip('My Desktop Widgets (Click to open Control Center)');
  tray.on('click', openDashboard);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Control Center', click: openDashboard },
    { type: 'separator' },
    { label: 'Quit', click: () => { app.isQuitting = true; app.quit(); } }
  ]));
}

app.whenReady().then(() => {
  const { enabledWidgets: en } = loadConfig();
  windows.clock = createWidgetWindow({ width: 300, height: 150, x: 40, y: 80, file: 'index.html', show: en.clock !== false });
  windows.weather = createWidgetWindow({ width: 300, height: 160, x: 40, y: 245, file: 'weather.html', show: en.weather !== false });
windows.photos = createWidgetWindow({ width: 280, height: 280, x: 360, y: 80, file: 'photos.html', resizable: true, minWidth: 160, minHeight: 160, show: en.photos !== false });  windows.sysmon = createWidgetWindow({ width: 280, height: 185, x: 660, y: 80, file: 'sysmon.html', resizable: true, minWidth: 240, minHeight: 170, show: en.sysmon !== false });
  windows.music = createWidgetWindow({ width: 320, height: 165, x: 360, y: 375, file: 'music.html', show: en.music !== false });
  windows.calendar = createWidgetWindow({ width: 300, height: 260, x: 40, y: 420, file: 'calendar.html', resizable: true, minWidth: 240, minHeight: 180, show: en.calendar !== false });
  windows.tasks = createWidgetWindow({ width: 300, height: 260, x: 660, y: 280, file: 'tasks.html', resizable: true, minWidth: 240, minHeight: 180, show: en.tasks !== false });
  windows.island = createDynamicIsland(en.island !== false);

  createTray();
  openDashboard();
  startMediaBridge();
  startSysmonLoop();
  startDeviceStatusLoop();
});

app.on('before-quit', () => {
  app.isQuitting = true;
  if (mediaProc) mediaProc.kill();
});