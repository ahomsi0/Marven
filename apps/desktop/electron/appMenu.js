// The application menu: Electron's default one without Reload and Force Reload.
// Those reload Marven itself, which ends a running reply and drops the editor's
// state, and their shortcut (⌘R / Ctrl+R) is the one people press to refresh a
// page in the in-app browser or to search the terminal's history.

/** @returns {Electron.MenuItemConstructorOptions[]} */
function appMenuTemplate({ platform = process.platform, isPackaged }) {
  const mac = platform === 'darwin';
  return [
    ...(mac ? [{ role: 'appMenu' }] : []),
    { role: 'fileMenu' },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        // Without the shortcut, so it can't be pressed by accident in development either.
        ...(isPackaged ? [] : [{ label: 'Reload Marven', click: (_item, win) => win?.webContents.reload() }]),
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
  ];
}

module.exports = { appMenuTemplate };
