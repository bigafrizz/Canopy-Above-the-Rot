const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');

const WEB_INDEX = path.join(__dirname, 'dist', 'web', 'index.html');
const SERVER_BUNDLE = path.join(__dirname, 'dist', 'server-bundle.cjs');

let lanServerHandle = null;

function createWindow() {
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 620,
    title: 'Canopy: Above the Rot',
    backgroundColor: '#0b1512',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.setMenuBarVisibility(false);

  if (process.argv.includes('--dev') || !fs.existsSync(WEB_INDEX)) {
    win.loadURL('http://localhost:5173');
  } else {
    win.loadFile(WEB_INDEX);
  }
}

ipcMain.handle('canopy:startLanHost', async (_event, port = 8787) => {
  try {
    if (lanServerHandle) {
      return {
        ok: true,
        port: lanServerHandle.port,
        lanUrls: lanServerHandle.lanUrls,
      };
    }
    const { createCanopyServer } = require(SERVER_BUNDLE);
    const saveDir = path.join(app.getPath('userData'), 'lan-rooms');
    lanServerHandle = await createCanopyServer({ port: Number(port) || 8787, saveDir });
    return {
      ok: true,
      port: lanServerHandle.port,
      lanUrls: lanServerHandle.lanUrls,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});

ipcMain.handle('canopy:stopLanHost', async () => {
  if (lanServerHandle) {
    const h = lanServerHandle;
    lanServerHandle = null;
    await h.close();
  }
  return { ok: true };
});

ipcMain.handle('canopy:getLanHostStatus', async () => {
  if (!lanServerHandle) {
    return { running: false, lanUrls: [] };
  }
  return {
    running: true,
    port: lanServerHandle.port,
    lanUrls: lanServerHandle.lanUrls,
  };
});

ipcMain.handle('canopy:openExternal', async (_event, url) => {
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
    await shell.openExternal(url);
  }
});

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', async () => {
  if (lanServerHandle) {
    const h = lanServerHandle;
    lanServerHandle = null;
    await h.close();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
