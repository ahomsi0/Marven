// Preload for the notch indicator window: receive status, report clicks.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('marvenNotch', {
  /** cb({ status: { state, text }, topInset, notched }) */
  onStatus: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on('notch:status', handler);
    return () => ipcRenderer.removeListener('notch:status', handler);
  },
  /** The page is listening for status. */
  ready: () => ipcRenderer.send('notch:ready'),
  open: () => ipcRenderer.send('notch:open'),
  stop: () => ipcRenderer.send('notch:stop'),
  setInteractive: (on) => ipcRenderer.send('notch:set-interactive', !!on),
});
