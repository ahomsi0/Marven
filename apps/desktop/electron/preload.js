const { contextBridge, ipcRenderer } = require('electron');

// Subscribe to a main → renderer channel; returns an unsubscribe function.
const subscribe = (channel) => (cb) => {
  const handler = (_e, data) => cb(data);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld('marvenElectron', {
  onTriggerVoice: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('trigger-voice', handler);
    return () => ipcRenderer.removeListener('trigger-voice', handler);
  },
  platform: process.platform,
  minimize: () => ipcRenderer.send('window-minimize'),
  maximize: () => ipcRenderer.send('window-maximize'),
  close: () => ipcRenderer.send('window-close'),
  // Bounce the Dock icon / flash the taskbar when a notification can't show.
  requestAttention: () => ipcRenderer.send('window-request-attention'),
  openFolderDialog: () => ipcRenderer.invoke('dialog-open-folder'),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  /** Last ~300 redacted log lines (main process + renderer warnings/errors). */
  getRecentLogs: () => ipcRenderer.invoke('get-recent-logs'),
  saveSettings: (settings) => ipcRenderer.invoke('save-settings', settings),
  // What went wrong with the settings file, once: see electron/settingsFile.js.
  takeSettingsProblem: () => ipcRenderer.invoke('take-settings-problem'),
  onSettingsProblem: subscribe('settings-problem'),
  // Asks the user, in a native dialog, to trust an MCP server command.
  mcpTrust: (command) => ipcRenderer.invoke('mcp-trust', command),
  openExternal: (url, browser) => ipcRenderer.invoke('open-external', url, browser),
  openFolderInBrowser: (root, relPath) => ipcRenderer.invoke('open-folder-in-browser', root, relPath),
  getVersion: () => ipcRenderer.invoke('get-version'),
  checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  /** Start watching a workspace root for file changes (Electron only). */
  workspaceWatchStart: (rootPath) => ipcRenderer.invoke('marven-workspace-watch', rootPath),
  workspaceWatchStop: () => ipcRenderer.invoke('marven-workspace-watch-stop'),
  onWorkspaceFileEvent: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on('marven-workspace-file-event', handler);
    return () => ipcRenderer.removeListener('marven-workspace-file-event', handler);
  },
  /** The last thing the updater reported, or null. */
  getUpdateStatus: () => ipcRenderer.invoke('get-update-status'),
  onUpdateStatus: (cb) => {
    const handler = (_event, data) => cb(data);
    ipcRenderer.on('update-status', handler);
    return () => ipcRenderer.removeListener('update-status', handler);
  },
  // ── Native speech-to-text (transcribe.cpp in a utility process) ─────────────
  stt: {
    status: () => ipcRenderer.invoke('stt-native:status'),
    /** pcm: 16 kHz mono Float32Array. Resolves { text, ms }. */
    transcribe: (modelId, pcm, vocabulary, language) => ipcRenderer.invoke('stt-native:transcribe', modelId, pcm, vocabulary, language),
    /** Load a downloaded model ahead of the first utterance. */
    warm: (modelId) => ipcRenderer.invoke('stt-native:warm', modelId),
    /** Resolves { ok, cancelled?, error? } when the download ends. */
    download: (modelId) => ipcRenderer.invoke('stt-native:download', modelId),
    cancelDownload: () => ipcRenderer.invoke('stt-native:cancel-download'),
    remove: (modelId) => ipcRenderer.invoke('stt-native:remove', modelId),
    onProgress: subscribe('stt-native:progress'),
  },
  // ── Notch indicator (macOS, Windows) ───────────────────────────────────────
  notch: {
    /** NotchStatus (lib/notch/status.ts): shown in the notch while this window is out of sight. */
    update: (status) => ipcRenderer.send('notch:update', status),
    /** The notch's stop button was clicked. */
    onStop: subscribe('notch-stop'),
    /** { id, value, always }: a button of its question was pressed. */
    onAnswer: subscribe('notch-answer'),
  },
  /** Keep timers running while minimized so the wake word keeps listening. */
  setBackgroundListening: (on) => ipcRenderer.send('voice:set-background-listening', !!on),
  /** The microphone test and choice in Settings. */
  microphone: {
    testing: (on) => ipcRenderer.send('voice:testing-microphone', !!on),
    /** 'granted', 'denied', 'not-determined', 'restricted' or 'unknown'. */
    access: () => ipcRenderer.invoke('voice:microphone-access'),
    /** The system's settings: 'privacy' (who may use it) or 'sound' (volume, which one). */
    openSettings: (page) => ipcRenderer.invoke('voice:open-microphone-settings', page),
  },
  // Neural speech detection for the wake word: 512 samples at 16 kHz → probability.
  vad: {
    warm: () => ipcRenderer.invoke('vad:warm'),
    frame: (samples) => ipcRenderer.invoke('vad:frame', samples),
    reset: () => ipcRenderer.send('vad:reset'),
  },
  // ── Mini Me ────────────────────────────────────────────────────────────────
  // Main window side: status, wake-word hand-over, threads and settings requests.
  companionStatus: () => ipcRenderer.invoke('companion-status'),
  // Linux: Settings → Mini Me's "Restart now" (main only acts while Mini Me waits for XWayland).
  relaunchForMiniMe: () => ipcRenderer.invoke('mini-me:relaunch-xwayland'),
  onCompanionVisibility: subscribe('companion-visibility'),
  onCompanionOpenThread: subscribe('companion-open-thread'),
  // The answer to a companion-open-thread hand-off: { id, ok, reason? }.
  ackCompanionOpenThread: (ack) => ipcRenderer.send('companion-open-thread:ack', ack),
  // Mini Me's projects that are still there: real paths, null for the rest.
  companionProjectFolders: (roots) => ipcRenderer.invoke('companion-project-folders', roots),
  onCompanionOpenSettings: subscribe('companion-open-settings'),
  // What the agent is waiting for ({ kind, detail }, or null), and Mini Me's Review button.
  /** { id, accept }: the user told Mini Me. */
  onCompanionAnswerAgent: subscribe('companion-answer-agent'),
  onCompanionMisheard: subscribe('companion-misheard'),
  companionAgentWaiting: (waiting) => ipcRenderer.send('companion-agent-waiting', waiting),
  onCompanionReviewAgent: subscribe('companion-review-agent'),

  // ── Interactive terminal (node-pty) ────────────────────────────────────────
  // Renderer: TerminalView calls these to drive a real shell PTY. The id is a
  // stable per-workspace string so the PTY persists across UI remounts.
  ptyStart: (args) => ipcRenderer.invoke('pty-start', args),
  ptyWrite: (args) => ipcRenderer.send('pty-write', args),
  ptyResize: (args) => ipcRenderer.send('pty-resize', args),
  ptyKill: (args) => ipcRenderer.send('pty-kill', args),
  onPtyData: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on('pty-data', handler);
    return () => ipcRenderer.removeListener('pty-data', handler);
  },
  onPtyExit: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on('pty-exit', handler);
    return () => ipcRenderer.removeListener('pty-exit', handler);
  },

  // Codebase indexing — moved to /api/index/* (see lib/index/client.ts). The
  // renderer talks to the Next.js server directly; no IPC bridge needed.

  // ── In-app browser ──────────────────────────────────────────────────────────
  // A native view the main process layers over the chat's browser panel.
  // `bounds` is the panel viewport's rect in CSS pixels.
  browser: {
    show: (bounds) => ipcRenderer.invoke("browser-show", bounds),
    setBounds: (bounds) => ipcRenderer.send("browser-bounds", bounds),
    hide: () => ipcRenderer.send("browser-hide"),
    freeze: () => ipcRenderer.invoke("browser-freeze"),
    unfreeze: () => ipcRenderer.send("browser-unfreeze"),
    setFocused: (focused) => ipcRenderer.send("browser-focus", focused),
    snapshot: () => ipcRenderer.invoke("browser-get-snapshot"),
    newTab: (url) => ipcRenderer.invoke("browser-new-tab", url),
    closeTab: (id) => ipcRenderer.send("browser-close-tab", id),
    activateTab: (id) => ipcRenderer.send("browser-activate-tab", id),
    moveTab: (id, toIndex) => ipcRenderer.send("browser-move-tab", id, toIndex),
    reopenClosedTab: () => ipcRenderer.send("browser-reopen-tab"),
    navigate: (id, url) => ipcRenderer.invoke("browser-navigate", id, url),
    command: (id, name) => ipcRenderer.send("browser-command", id, name),
    /** `{ url, title, selection, text }` of a tab (active one if no id), or null. */
    extractPage: (id) => ipcRenderer.invoke("browser-extract-page", id),
    find: (id, text, options) => ipcRenderer.send("browser-find", id, text, options),
    stopFind: (id) => ipcRenderer.send("browser-stop-find", id),
    answerAuth: (id, username, password) => ipcRenderer.send("browser-auth", id, username, password),
    setMenuLabels: (labels) => ipcRenderer.send("browser-menu-labels", labels),
    toggleBookmark: (url, title) => ipcRenderer.invoke("browser-toggle-bookmark", url, title),
    removeBookmark: (id) => ipcRenderer.invoke("browser-remove-bookmark", id),
    listBookmarks: (query) => ipcRenderer.invoke("browser-bookmarks", query),
    isBookmarked: (url) => ipcRenderer.invoke("browser-is-bookmarked", url),
    suggest: (query) => ipcRenderer.invoke("browser-suggest", query),
    setBlocking: (host, enabled) => ipcRenderer.send("browser-set-blocking", host, enabled),
    cancelDownload: (id) => ipcRenderer.send("browser-cancel-download", id),
    showDownload: (id) => ipcRenderer.send("browser-show-download", id),
    clearBrowsingData: () => ipcRenderer.invoke("browser-clear-data"),
    // Marven's agent driving its own tabs (electron/browser/agent.js).
    agent: {
      run: (runId, conversationId, action) => ipcRenderer.invoke("browser-agent-run", runId, conversationId, action),
      resume: () => ipcRenderer.send("browser-agent-resume"),
      takeOver: () => ipcRenderer.send("browser-agent-take-over"),
      end: (runId) => ipcRenderer.send("browser-agent-end", runId),
    },
    onSnapshot: (cb) => {
      const handler = (_e, data) => cb(data);
      ipcRenderer.on("browser-snapshot", handler);
      return () => ipcRenderer.removeListener("browser-snapshot", handler);
    },
    onFocusAddress: (cb) => {
      const handler = () => cb();
      ipcRenderer.on("browser-focus-address", handler);
      return () => ipcRenderer.removeListener("browser-focus-address", handler);
    },
    onOpenFind: (cb) => {
      const handler = () => cb();
      ipcRenderer.on("browser-open-find", handler);
      return () => ipcRenderer.removeListener("browser-open-find", handler);
    },
  },

  // ── LSP bridge ────────────────────────────────────────────────────────────
  lsp: {
    ensure: (languageId) => ipcRenderer.invoke("lsp-ensure", languageId),
    openSession: (opts) => ipcRenderer.invoke("lsp-open-session", opts),
    closeSession: (sessionId) => ipcRenderer.invoke("lsp-close-session", sessionId),
    didChange: (sessionId, payload) => ipcRenderer.send("lsp-did-change", { sessionId, payload }),
    request: (sessionId, method, params) =>
      ipcRenderer.invoke("lsp-request", { sessionId, method, params }),
    restart: (languageId) => ipcRenderer.invoke("lsp-restart", languageId),
    onNotification: (cb) => {
      const handler = (_e, data) => cb(data);
      ipcRenderer.on("lsp-notification", handler);
      return () => ipcRenderer.removeListener("lsp-notification", handler);
    },
    onStatus: (cb) => {
      const handler = (_e, data) => cb(data);
      ipcRenderer.on("lsp-status", handler);
      return () => ipcRenderer.removeListener("lsp-status", handler);
    },
  },
});
