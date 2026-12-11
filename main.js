const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { app, BrowserWindow, Tray, Menu, nativeImage, screen, ipcMain, dialog } = require('electron');

let clockWindow = null;
let islandWindow = null;
let photoWindow = null;
let weatherWindow = null;
let tray = null;

// Saves user preferences (photo folder, weather city) between restarts
function getConfigPath() {
  return path.join(app.getPath('userData'), 'config.json');
}

function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(getConfigPath(), 'utf8'));
  } catch {
    return { photoFolder: null, city: 'Bhopal' };
  }
}

function saveConfig(partial) {
  const updated = { ...loadConfig(), ...partial };
  fs.writeFileSync(getConfigPath(), JSON.stringify(updated, null, 2));
  return updated;
}

function readPhotosFromFolder(folderPath) {
  if (!folderPath || !fs.existsSync(folderPath)) return [];
  const allowed = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
  return fs
    .readdirSync(folderPath)
    .filter((f) => allowed.has(path.extname(f).toLowerCase()))
    .map((f) => pathToFileURL(path.join(folderPath, f)).href);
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

function createWidgetWindow({ width, height, x, y, file }) {
  const win = new BrowserWindow({
    width,
    height,
    x,
    y,
    transparent: true,
    frame: false,
    resizable: false,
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

// IPC handlers
ipcMain.on('island-ignore-mouse', (_event, ignore) => {
  if (islandWindow) {
    islandWindow.setIgnoreMouseEvents(ignore, { forward: true });
  }
});

ipcMain.handle('pick-photo-folder', async () => {
  const result = await dialog.showOpenDialog({ properties: ['openDirectory'] });
  if (result.canceled || !result.filePaths.length) return [];
  const folder = result.filePaths[0];
  saveConfig({ photoFolder: folder });
  return readPhotosFromFolder(folder);
});

ipcMain.handle('get-photos', () => {
  const { photoFolder } = loadConfig();
  return readPhotosFromFolder(photoFolder);
});

ipcMain.handle('get-city', () => loadConfig().city || 'Bhopal');

ipcMain.handle('save-city', (_event, city) => {
  saveConfig({ city });
  return city;
});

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
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() }
  ]);

  tray.setContextMenu(menu);
}

app.whenReady().then(() => {
  clockWindow = createWidgetWindow({ width: 300, height: 150, x: 40, y: 80, file: 'index.html' });
  weatherWindow = createWidgetWindow({ width: 300, height: 160, x: 40, y: 245, file: 'weather.html' });
  photoWindow = createWidgetWindow({ width: 280, height: 280, x: 360, y: 80, file: 'photos.html' });
  createDynamicIsland();
  createTray();
});

app.on('window-all-closed', () => {
  app.quit();
});