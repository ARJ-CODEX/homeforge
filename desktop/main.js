/* HomeForge for Windows — A.R.J. Secure Electron shell: sandboxed renderer,
   context isolation, no Node integration, least-privilege IPC, single instance. */
const { app, BrowserWindow, Menu, shell, ipcMain, dialog } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');

// The only page this shell may ever show: the bundled index.html
// (a #hash for in-app views is fine). Any other file:// URL — for
// example an HTML file dragged onto the window — is refused, so
// foreign markup never runs inside the app shell with its preload.
const APP_PAGE = pathToFileURL(path.join(__dirname, '..', 'index.html')).href;
const isAppPage = (url) => typeof url === 'string' &&
  (url === APP_PAGE || url.startsWith(APP_PAGE + '#'));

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
      else {
        // A reload (Ctrl+R / View menu) that beforeunload tried to stop
        // because of unsaved work or a running operation: Electron
        // would otherwise cancel it silently with no explanation. Ask
        // plainly instead; preventDefault() here is Electron's way of
        // letting the unload proceed. (Window close never reaches this
        // branch unapproved: the close handler above asks Stay/Exit
        // first and only then sets allowClose.)
        let choice = 0;
        try {
          choice = dialog.showMessageBoxSync(w, {
            type: 'warning', buttons: ['Stay', 'Reload anyway'],
            defaultId: 0, cancelId: 0, title: 'HomeForge',
            message: 'Reload HomeForge?',
            detail: 'You have unsaved changes or an operation is still running. Reloading will lose them.'
          });
        } catch (e) { choice = 0; /* cannot ask: stay, lose nothing */ }
        if (choice === 1) event.preventDefault();
      }
    });
  }

    // Block navigation away from the bundled app page (including a
    // dragged-in local HTML file) and deny new windows.
    const guardNavigation = (event, url) => {
      if (!isAppPage(url)) event.preventDefault();
    };
    mainWindow.webContents.on('will-navigate', guardNavigation);
    mainWindow.webContents.on('will-redirect', guardNavigation);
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
    if (!event.senderFrame || !isAppPage(String(event.senderFrame.url))) throw new Error('Forbidden');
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
