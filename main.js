const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');
const si = require('systeminformation');
const googleAuth = require('./google-auth');
const { app, BrowserWindow, Tray, Menu, nativeImage, screen, ipcMain, dialog } = require('electron');

let clockWindow = null;
let islandWindow = null;
let photoWindow = null;
let weatherWindow = null;
let sysmonWindow = null;
let musicWindow = null;
let calendarWindow = null;
let tasksWindow = null;
let tray = null;
let mediaProc = null;

function getConfigPath() {
  return path.join(app.getPath('userData'), 'config.json');
}

function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(getConfigPath(), 'utf8'));
  } catch {
    return { photoFolder: null, musicFolder: null, city: 'Bhopal', sysmonOrder: null };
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
    .map((f) => ({
      name: path.parse(f).name,
      url: pathToFileURL(path.join(folderPath, f)).href
    }));
}

function createTrayIcon() {
  const size = 16;
  const buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - 7.5;
      const dy = y - 7.5;
      const idx = (y * size + x) * 4;
      if (Math.sqrt(dx * dx + dy * dy) <= 6.5) {
        buf[idx] = 255;
        buf[idx + 1] = 200;
        buf[idx + 2] = 60;
        buf[idx + 3] = 255;
      }
    }
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}

function createWidgetWindow({ width, height, x, y, file, resizable = false, minWidth, minHeight }) {
  const win = new BrowserWindow({
    width,
    height,
    x,
    y,
    minWidth,
    minHeight,
    transparent: true,
    frame: false,
    resizable,
    skipTaskbar: true,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true
    }
  });
  win.loadFile(file);
  return win;
}

function createDynamicIsland() {
  const { bounds } = screen.getPrimaryDisplay();
  const windowWidth = 400;
  const windowHeight = 140;

  islandWindow = new BrowserWindow({
    width: windowWidth,
    height: windowHeight,
    x: Math.round(bounds.x + (bounds.width - windowWidth) / 2),
    y: bounds.y + 6,
    transparent: true,
    frame: false,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  islandWindow.setAlwaysOnTop(true, 'screen-saver');
  islandWindow.setIgnoreMouseEvents(true, { forward: true });
  islandWindow.loadFile('island.html');
}

function startMediaBridge() {
  const scriptPath = path.join(__dirname, 'media-bridge.ps1');
  mediaProc = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath], {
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
        if (musicWindow && !musicWindow.isDestroyed()) musicWindow.webContents.send('media-update', data);
        if (islandWindow && !islandWindow.isDestroyed()) islandWindow.webContents.send('media-update', data);
      } catch {}
    }
  });

  setInterval(() => {
    if (mediaProc && mediaProc.stdin.writable) mediaProc.stdin.write('poll\n');
  }, 2500);
}

// Ultra-lightweight system monitor (uses built-in os module for CPU/RAM -> zero lag)
let prevCpu = os.cpus();
function getFastCpuPercent() {
  const curr = os.cpus();
  let idleDiff = 0;
  let totalDiff = 0;
  for (let i = 0; i < curr.length; i++) {
    const p = prevCpu[i].times;
    const c = curr[i].times;
    const pTotal = p.user + p.nice + p.sys + p.idle + p.irq;
    const cTotal = c.user + c.nice + c.sys + c.idle + c.irq;
    idleDiff += c.idle - p.idle;
    totalDiff += cTotal - pTotal;
  }
  prevCpu = curr;
  return totalDiff > 0 ? Math.round((1 - idleDiff / totalDiff) * 100) : 0;
}

function startSysmonLoop() {
  let cachedDiskPct = 0;
  let cachedGpu = { text: 'Active', pct: 0 };
  let cachedNpu = 'N/A';

  // Heavy checks (Disk + GPU info) only run once at startup and every 60 seconds
  async function refreshSlowStats() {
    try {
      const [disks, gfx] = await Promise.all([si.fsSize(), si.graphics()]);
      const mainDisk = disks.find((d) => d.mount.startsWith('C')) || disks[0];
      cachedDiskPct = mainDisk ? Math.round(mainDisk.use || 0) : 0;

      const gpuCtrl = (gfx.controllers || []).find((c) => typeof c.utilizationGpu === 'number') || gfx.controllers[0];
      const gpuPct = gpuCtrl && typeof gpuCtrl.utilizationGpu === 'number' ? Math.round(gpuCtrl.utilizationGpu) : 0;
      const gpuText = gpuCtrl && typeof gpuCtrl.utilizationGpu === 'number'
        ? `${gpuPct}%`
        : (gpuCtrl?.model?.slice(0, 14) || 'Active');
      cachedGpu = { text: gpuText, pct: gpuPct };

      const npuCtrl = (gfx.controllers || []).find((c) => /npu|neural/i.test(c.model || ''));
      cachedNpu = npuCtrl ? 'Active' : 'N/A';
    } catch {}
  }

  refreshSlowStats();
  setInterval(refreshSlowStats, 60000);

  // Fast checks (CPU + RAM + WiFi) run every 3 seconds with almost zero CPU cost
  setInterval(async () => {
    if (!sysmonWindow || sysmonWindow.isDestroyed() || !sysmonWindow.isVisible()) return;
    try {
      const cpuPct = getFastCpuPercent();
      const totalMem = os.totalmem();
      const usedMem = totalMem - os.freemem();
      const ramPct = Math.round((usedMem / totalMem) * 100);
      const ramText = `${(usedMem / 1e9).toFixed(1)}/${(totalMem / 1e9).toFixed(0)} GB (${ramPct}%)`;

      const net = await si.networkStats();
      const totalBps = (net || []).reduce((acc, n) => acc + (n.rx_sec || 0) + (n.tx_sec || 0), 0);
      const wifiText = totalBps > 1024 * 1024
        ? `${(totalBps / (1024 * 1024)).toFixed(1)} MB/s`
        : `${Math.round(totalBps / 1024)} KB/s`;
      const wifiPct = Math.min(100, Math.round((totalBps / (10 * 1024 * 1024)) * 100));

      sysmonWindow.webContents.send('sys-stats', {
        cpu:  { label: 'CPU',  value: `${cpuPct}%`, pct: cpuPct },
        gpu:  { label: 'GPU',  value: cachedGpu.text, pct: cachedGpu.pct },
        ram:  { label: 'RAM',  value: ramText, pct: ramPct },
        wifi: { label: 'WiFi', value: wifiText, pct: wifiPct },
        disk: { label: 'Disk', value: `${cachedDiskPct}%`, pct: cachedDiskPct },
        npu:  { label: 'NPU',  value: cachedNpu, pct: 0 }
      });
    } catch {}
  }, 3000);
}

// IPC handlers
ipcMain.on('island-ignore-mouse', (_e, ignore) => {
  if (islandWindow) islandWindow.setIgnoreMouseEvents(ignore, { forward: true });
});

ipcMain.on('media-control', (_e, cmd) => {
  if (mediaProc && mediaProc.stdin.writable) mediaProc.stdin.write(`${cmd}\n`);
});

ipcMain.on('update-island-media', (_e, data) => {
  if (islandWindow && !islandWindow.isDestroyed()) islandWindow.webContents.send('media-update', data);
});

ipcMain.on('resize-sysmon', (_e, height) => {
  if (sysmonWindow && !sysmonWindow.isDestroyed()) {
    const [w] = sysmonWindow.getSize();
    sysmonWindow.setSize(w, height);
  }
});

ipcMain.handle('pick-photo-folder', async () => {
  const res = await dialog.showOpenDialog({ properties: ['openDirectory'] });
  if (res.canceled || !res.filePaths.length) return [];
  saveConfig({ photoFolder: res.filePaths[0] });
  return readFiles(res.filePaths[0], ['.jpg', '.jpeg', '.png', '.webp', '.gif']).map((x) => x.url);
});

ipcMain.handle('get-photos', () =>
  readFiles(loadConfig().photoFolder, ['.jpg', '.jpeg', '.png', '.webp', '.gif']).map((x) => x.url)
);

ipcMain.handle('pick-music-folder', async () => {
  const res = await dialog.showOpenDialog({ properties: ['openDirectory'] });
  if (res.canceled || !res.filePaths.length) return [];
  saveConfig({ musicFolder: res.filePaths[0] });
  return readFiles(res.filePaths[0], ['.mp3', '.wav', '.m4a', '.ogg', '.flac']);
});

ipcMain.handle('get-music-tracks', () =>
  readFiles(loadConfig().musicFolder, ['.mp3', '.wav', '.m4a', '.ogg', '.flac'])
);

ipcMain.handle('get-city', () => loadConfig().city || 'Bhopal');
ipcMain.handle('save-city', (_e, city) => { saveConfig({ city }); return city; });
ipcMain.handle('get-sysmon-order', () => loadConfig().sysmonOrder);
ipcMain.handle('save-sysmon-order', (_e, sysmonOrder) => { saveConfig({ sysmonOrder }); return sysmonOrder; });

ipcMain.handle('google-sign-in', () => googleAuth.signIn());
ipcMain.handle('get-calendar-events', () => googleAuth.getCalendarEvents());
ipcMain.handle('get-tasks', () => googleAuth.getTasks());
ipcMain.handle('complete-task', (_e, listId, taskId) => googleAuth.completeTask(listId, taskId));
ipcMain.handle('add-task', (_e, listId, title) => googleAuth.addTask(listId, title));

function toggleWindow(win) {
  win.isVisible() ? win.hide() : win.show();
}

function createTray() {
  tray = new Tray(createTrayIcon());
  tray.setToolTip('My Desktop Widgets');

  const menu = Menu.buildFromTemplate([
    { label: 'Show / Hide Dynamic Island', click: () => toggleWindow(islandWindow) },
    { label: 'Show / Hide Clock', click: () => toggleWindow(clockWindow) },
    { label: 'Show / Hide Weather', click: () => toggleWindow(weatherWindow) },
    { label: 'Show / Hide Photos', click: () => toggleWindow(photoWindow) },
    { label: 'Show / Hide System Monitor', click: () => toggleWindow(sysmonWindow) },
    { label: 'Show / Hide Music', click: () => toggleWindow(musicWindow) },
    { label: 'Show / Hide Calendar', click: () => toggleWindow(calendarWindow) },
    { label: 'Show / Hide Tasks', click: () => toggleWindow(tasksWindow) },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() }
  ]);

  tray.setContextMenu(menu);
}

app.whenReady().then(() => {
  clockWindow = createWidgetWindow({ width: 300, height: 150, x: 40, y: 80, file: 'index.html' });
  weatherWindow = createWidgetWindow({ width: 300, height: 160, x: 40, y: 245, file: 'weather.html' });
  photoWindow = createWidgetWindow({ width: 280, height: 280, x: 360, y: 80, file: 'photos.html' });
  sysmonWindow = createWidgetWindow({
    width: 280, height: 185, x: 660, y: 80, file: 'sysmon.html',
    resizable: true, minWidth: 240, minHeight: 170
  });
  musicWindow = createWidgetWindow({ width: 320, height: 190, x: 360, y: 375, file: 'music.html' });
  calendarWindow = createWidgetWindow({
    width: 300, height: 260, x: 40, y: 420, file: 'calendar.html',
    resizable: true, minWidth: 240, minHeight: 180
  });
  tasksWindow = createWidgetWindow({
    width: 300, height: 260, x: 660, y: 280, file: 'tasks.html',
    resizable: true, minWidth: 240, minHeight: 180
  });

  createDynamicIsland();
  createTray();
  startMediaBridge();
  startSysmonLoop();
});

app.on('before-quit', () => {
  if (mediaProc) mediaProc.kill();
});

app.on('window-all-closed', () => app.quit());