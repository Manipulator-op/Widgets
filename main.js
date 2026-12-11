const path = require('path');
const { app, BrowserWindow, Tray, Menu, nativeImage, screen, ipcMain } = require('electron');

let clockWindow = null;
let islandWindow = null;
let tray = null;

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

function createClockWidget() {
  clockWindow = new BrowserWindow({
    width: 300,
    height: 150,
    transparent: true,
    frame: false,
    resizable: false,
    skipTaskbar: true,
    hasShadow: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  clockWindow.loadFile('index.html');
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

  // Keeps the island above normal windows at the top edge
  islandWindow.setAlwaysOnTop(true, 'screen-saver');
  // Lets clicks pass through transparent areas while still detecting hover
  islandWindow.setIgnoreMouseEvents(true, { forward: true });

  islandWindow.loadFile('island.html');
}

ipcMain.on('island-ignore-mouse', (_event, ignore) => {
  if (islandWindow) {
    islandWindow.setIgnoreMouseEvents(ignore, { forward: true });
  }
});

function createTray() {
  tray = new Tray(createTrayIcon());
  tray.setToolTip('My Desktop Widgets');

  const menu = Menu.buildFromTemplate([
    {
      label: 'Show / Hide Clock',
      click: () => {
        clockWindow.isVisible() ? clockWindow.hide() : clockWindow.show();
      }
    },
    {
      label: 'Show / Hide Dynamic Island',
      click: () => {
        islandWindow.isVisible() ? islandWindow.hide() : islandWindow.show();
      }
    },
    {
      label: 'Clock Always on Top',
      type: 'checkbox',
      checked: false,
      click: (menuItem) => {
        clockWindow.setAlwaysOnTop(menuItem.checked);
      }
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => app.quit()
    }
  ]);

  tray.setContextMenu(menu);
}

app.whenReady().then(() => {
  createClockWidget();
  createDynamicIsland();
  createTray();
});

app.on('window-all-closed', () => {
  app.quit();
});