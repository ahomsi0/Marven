// The notch indicator (macOS and Windows): a small always-on-top, never-focused
// window at the top of the screen, around the notch on a Mac and as a floating
// pill on Windows. It shows a voice request's progress while Marven's
// main window is out of sight (minimized, hidden, behind other apps, or on
// another Space). The main window reports status (hooks/useNotchStatus.ts);
// this decides when the indicator is visible and where.

const path = require('path');
const { BrowserWindow, screen } = require('electron');
const { notchLayout, floatingLayout, sanitizeNotchStatus, sanitizeNotchAnswer } = require('./notchPlacement');

/** Lets the page's collapse animation finish before the window hides. */
const HIDE_DELAY_MS = 260;

function createNotch({ appPort, getMainWindow, onOpen, onStop, onAnswer = () => {}, platform = process.platform }) {
  const windows = platform === 'win32';
  const enabled = platform === 'darwin' || windows;
  const url = `http://localhost:${appPort}/notch`;
  const appOrigin = `http://localhost:${appPort}`;
  let win = null;
  let ready = false;
  let status = { state: 'idle', text: '' };
  let layout = null;
  let hideTimer = null;
  let disposed = false;

  const alive = () => !!win && !win.isDestroyed();

  function mainInView() {
    const mw = getMainWindow();
    return !!mw && !mw.isDestroyed() && mw.isVisible() && !mw.isMinimized() && mw.isFocused();
  }

  function send(shown = status) {
    if (!alive() || !ready) return;
    win.webContents.send('notch:status', { status: shown, topInset: layout ? layout.topInset : 0, floating: windows });
  }

  function isNotchUrl(target) {
    try {
      const u = new URL(target);
      return u.origin === appOrigin && u.pathname === '/notch';
    } catch {
      return false;
    }
  }

  function ensureWindow() {
    if (alive()) return win;
    const w = new BrowserWindow({
      width: 440,
      height: 120,
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      focusable: false,
      skipTaskbar: true,
      show: false,
      // Lets the window sit over the menu bar instead of being pushed below it.
      enableLargerThanScreen: true,
      backgroundColor: '#00000000',
      ...(windows ? {} : { type: 'panel' }),
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        preload: path.join(__dirname, 'notchPreload.js'),
      },
    });
    win = w;
    ready = false;
    // Above the menu bar, on every Space, and over full-screen apps.
    w.setAlwaysOnTop(true, 'screen-saver');
    w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    w.setIgnoreMouseEvents(true, { forward: true });
    const block = (event, target) => { if (!isNotchUrl(target)) event.preventDefault(); };
    w.webContents.on('will-navigate', block);
    w.webContents.on('will-redirect', block);
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    // A reload (or a crashed renderer) needs a fresh 'notch:ready' before the next show.
    w.webContents.on('did-start-loading', () => { if (win === w) ready = false; });
    w.on('closed', () => {
      if (win === w) { win = null; ready = false; }
    });
    w.loadURL(url);
    return w;
  }

  function place() {
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    layout = windows ? floatingLayout(display) : notchLayout(display);
    const bounds = { x: layout.x, y: layout.y, width: layout.width, height: layout.height };
    win.setBounds(bounds);
    // Moving to a screen with another scale resizes the window by the old one: set it again there.
    if (windows) win.setBounds(bounds);
  }

  function refresh() {
    if (!enabled || disposed) return;
    const show = status.state !== 'idle' && !mainInView();
    if (show) {
      clearTimeout(hideTimer);
      hideTimer = null;
      ensureWindow();
      if (!ready) return; // 'notch:ready' calls refresh again
      if (!win.isVisible()) {
        // Placed only when appearing, so it doesn't jump between screens mid-request.
        place();
        send();
        win.showInactive();
      } else {
        send();
      }
      return;
    }
    if (!alive() || !win.isVisible() || hideTimer) return;
    // Let the page animate out, then hide.
    send({ state: 'idle', text: '' });
    hideTimer = setTimeout(() => {
      hideTimer = null;
      if (alive() && (status.state === 'idle' || mainInView())) {
        win.setIgnoreMouseEvents(true, { forward: true });
        win.hide();
      }
    }, HIDE_DELAY_MS);
  }

  function update(next) {
    status = sanitizeNotchStatus(next);
    refresh();
  }

  function fromNotch(event) {
    return alive() && event.sender === win.webContents;
  }

  function registerIpc(ipcMain) {
    ipcMain.on('notch:ready', (event) => {
      if (!fromNotch(event) || !isNotchUrl(event.sender.getURL())) return;
      ready = true;
      refresh();
    });
    ipcMain.on('notch:open', (event) => { if (fromNotch(event)) onOpen(status.state === 'approval'); });
    ipcMain.on('notch:stop', (event) => { if (fromNotch(event)) onStop(); });
    ipcMain.on('notch:answer', (event, answer) => {
      const checked = fromNotch(event) && isNotchUrl(event.sender.getURL()) && sanitizeNotchAnswer(answer, status);
      if (checked) onAnswer(checked);
    });
    ipcMain.on('notch:set-interactive', (event, on) => {
      if (fromNotch(event)) win.setIgnoreMouseEvents(!on, { forward: true });
    });
  }

  /** Main window focus, visibility or minimize changed. */
  function watchMainWindow(mw) {
    for (const evt of ['focus', 'blur', 'show', 'hide', 'minimize', 'restore']) mw.on(evt, refresh);
  }

  /**
   * For good: the main window still reports blur and status while it closes, and
   * a new indicator window then would keep the app from quitting.
   */
  function dispose() {
    disposed = true;
    clearTimeout(hideTimer);
    if (alive()) win.destroy();
    win = null;
  }

  return { update, refresh, registerIpc, watchMainWindow, dispose, webContentsId: () => (alive() ? win.webContents.id : null) };
}

module.exports = { createNotch };
