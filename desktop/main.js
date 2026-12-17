/* HomeForge for Windows — A.R.J. Secure Electron shell: sandboxed renderer,
   context isolation, no Node integration, least-privilege IPC, single instance. */
const { app, BrowserWindow, Menu, shell, ipcMain } = require('electron');
const path = require('path');

app.enableSandbox();
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  let mainWindow = null;
  const children = new Set();

  function createWindow() {
    mainWindow = new BrowserWindow({
      width: 1280, height: 860, minWidth: 380, minHeight: 560,
      backgroundColor: '#0b0b0f',
      title: 'HomeForge',
      icon: path.join(__dirname, '..', 'favicon.ico'),
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false
      }
    });
    children.add(mainWindow);
    mainWindow.once('ready-to-show', () => mainWindow.show());
    mainWindow.on('closed', () => { children.delete(mainWindow); mainWindow = null; });

  /* Back law (2026-12-17): closing the window asks Stay/Exit in-app first,
     with a warning when unsaved work or a running operation would be lost. */
  {
    const w = mainWindow;
    let allowClose = false, exitPromptOpen = false;
    w.on("close", (event) => {
      if (allowClose) return;
      event.preventDefault();
      if (exitPromptOpen) return;
      exitPromptOpen = true;
      w.webContents.executeJavaScript(
        "window.__arjRequestExit ? window.__arjRequestExit() : true")
        .then((ok) => {
          exitPromptOpen = false;
          if (ok) { allowClose = true; if (!w.isDestroyed()) w.close(); }
        })
        .catch(() => {
          exitPromptOpen = false; allowClose = true;
          if (!w.isDestroyed()) w.close();
        });
    });
    w.webContents.on("will-prevent-unload", (event) => {
      if (allowClose) event.preventDefault();
    });
  }

    // Block navigation away from the bundled app and deny new windows.
    mainWindow.webContents.on('will-navigate', (event, url) => {
      if (!url.startsWith('file://')) event.preventDefault();
    });
    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https:\/\//.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    mainWindow.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    mainWindow.loadFile(path.join(__dirname, '..', 'index.html'));
  }

  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  // The only IPC surface: report the app version. Payloads are validated.
  ipcMain.handle('homeforge:version', event => {
    if (!event.senderFrame || !String(event.senderFrame.url).startsWith('file://')) throw new Error('Forbidden');
    return app.getVersion();
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: 'HomeForge', submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'quit' }] },
      { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
      { label: 'View', submenu: [{ role: 'reload' }, { role: 'togglefullscreen' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }] }
    ]));
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });

  app.on('window-all-closed', () => {
    // No background services, workers or timers are left running.
    children.forEach(win => { if (!win.isDestroyed()) win.destroy(); });
    children.clear();
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('before-quit', () => { ipcMain.removeHandler('homeforge:version'); });
}
