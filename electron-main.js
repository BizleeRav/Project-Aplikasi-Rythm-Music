const { app, BrowserWindow, ipcMain, session, shell } = require('electron');
const path = require('path');
const http = require('http');

app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.setName('AuraBeat');

let mainWindow = null;
let autoUpdaterInstance = null;

function sendUpdateStatus(payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('update-status', payload);
  }
}

function initAutoUpdater() {
  if (!app.isPackaged) return;
  try {
    const { autoUpdater } = require('electron-updater');
    autoUpdaterInstance = autoUpdater;
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    // Stream the installer directly instead of slow blockmap HTTP Range patching on GitHub CDN.
    autoUpdater.disableDifferentialDownload = true;

    autoUpdater.on('checking-for-update', () => {
      sendUpdateStatus({ state: 'checking', version: app.getVersion() });
    });

    autoUpdater.on('update-available', (info) => {
      sendUpdateStatus({
        state: 'available',
        version: info?.version || '',
        notes: typeof info?.releaseNotes === 'string' ? info.releaseNotes : ''
      });
    });

    autoUpdater.on('update-not-available', () => {
      sendUpdateStatus({ state: 'up-to-date', version: app.getVersion() });
    });

    autoUpdater.on('download-progress', (p) => {
      sendUpdateStatus({
        state: 'downloading',
        percent: Math.round(p?.percent || 0),
        bytesPerSecond: p?.bytesPerSecond || 0,
        transferred: p?.transferred || 0,
        total: p?.total || 0
      });
    });

    autoUpdater.on('update-downloaded', (info) => {
      sendUpdateStatus({
        state: 'downloaded',
        version: info?.version || ''
      });
    });

    autoUpdater.on('error', (err) => {
      console.warn('[AutoUpdater] Error:', err?.message || err);
      sendUpdateStatus({
        state: 'error',
        message: err?.message || 'Gagal memeriksa update'
      });
    });

    setTimeout(() => {
      autoUpdater.checkForUpdatesAndNotify().catch(() => {});
    }, 4000);
  } catch (e) {
    console.warn('[AutoUpdater] Init failed:', e?.message || e);
  }
}

function ensureServerRunning() {
  return new Promise((resolve) => {
    let resolved = false;
    let started = false;

    const startLocal = () => {
      if (started) return;
      started = true;
      try {
        require('./server');
        setTimeout(() => {
          if (!resolved) {
            resolved = true;
            resolve(true);
          }
        }, 700);
      } catch (err) {
        console.error('[Electron] Failed to start internal server:', err);
        if (!resolved) {
          resolved = true;
          resolve(false);
        }
      }
    };

    const req = http.get('http://127.0.0.1:3100/api/health', (res) => {
      res.resume();
      if (!resolved) {
        resolved = true;
        resolve(true);
      }
    });
    req.setTimeout(500, () => {
      req.destroy();
      startLocal();
    });
    req.on('error', () => {
      startLocal();
    });
  });
}

async function createMainWindow() {
  await ensureServerRunning();

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 820,
    minWidth: 960,
    minHeight: 600,
    frame: false,
    title: 'AuraBeat',
    backgroundColor: '#080714',
    icon: path.join(__dirname, 'public', 'icons', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false
    }
  });

  mainWindow.setMenuBarVisibility(false);

  mainWindow.on('maximize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('window-maximized-changed', true);
    }
  });
  mainWindow.on('unmaximize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('window-maximized-changed', false);
    }
  });

  try {
    const rawUa = mainWindow.webContents.getUserAgent();
    const cleanUa = rawUa.replace(/Electron\/[0-9.]+\s*/i, '').replace(/AuraBeat\/[0-9.]+\s*/i, '');
    mainWindow.webContents.setUserAgent(cleanUa);
  } catch (e) {}

  const LOCAL_URL = 'http://localhost:3100';
  mainWindow.loadURL(LOCAL_URL).catch((err) => {
    console.error('[Electron] loadURL error:', err);
  });

  mainWindow.webContents.on('did-fail-load', (_, errorCode, errorDesc, validatedURL) => {
    if (validatedURL && (validatedURL.includes('localhost:3100') || validatedURL.includes('127.0.0.1:3100'))) {
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.loadURL(LOCAL_URL).catch(() => {});
        }
      }, 1000);
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http:') || url.startsWith('https:')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  initAutoUpdater();
}

ipcMain.on('window-minimize', () => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.minimize();
});

ipcMain.on('window-maximize', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});

ipcMain.on('window-close', () => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
});

ipcMain.handle('is-maximized', () => {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow.isMaximized() : false;
});

ipcMain.handle('get-app-version', () => app.getVersion());

ipcMain.handle('check-for-updates', async () => {
  if (!app.isPackaged) {
    return {
      supported: false,
      version: app.getVersion(),
      message: 'Auto-update berjalan otomatis pada versi .exe yang sudah di-install.'
    };
  }
  try {
    const updater = autoUpdaterInstance || require('electron-updater').autoUpdater;
    await updater.checkForUpdates();
    return { supported: true, version: app.getVersion() };
  } catch (err) {
    return {
      supported: true,
      version: app.getVersion(),
      error: err?.message || String(err)
    };
  }
});

ipcMain.on('install-update', () => {
  try {
    const { autoUpdater } = require('electron-updater');
    autoUpdater.quitAndInstall(false, true);
  } catch (e) {
    app.relaunch();
    app.exit(0);
  }
});

app.whenReady().then(() => {
  try {
    if (session && session.defaultSession) {
      const ua = session.defaultSession.getUserAgent();
      session.defaultSession.setUserAgent(ua.replace(/Electron\/[0-9.]+\s*/i, '').replace(/AuraBeat\/[0-9.]+\s*/i, ''));
    }
  } catch (e) {}

  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
