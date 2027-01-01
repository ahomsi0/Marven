const { app, BrowserWindow, globalShortcut, Tray, Menu, nativeImage, ipcMain, session, dialog, shell, safeStorage, utilityProcess, systemPreferences } = require('electron');
const { autoUpdater } = require('electron-updater');
const { execFile } = require('child_process');
const net  = require('net');
const http = require('http');
const fs   = require('fs');
const path = require('path');
const crypto = require('crypto');
const { terminalEnv } = require('./envSanitize');
const { createBrowserManager } = require('./browser/manager');
const { registerBrowserIpc } = require('./browser/ipc');
const { createApiToken, createRequestHeaderHandler, isTrustedIpcSender } = require('./apiToken');
const { HEALTH_NONCE_HEADER, createNonce, isValidHealthProof, probePort, claimIpv6Loopback } = require('./loopbackGuard');
// Holds [::1]:APP_PORT for the life of the app so no other program can answer
// "localhost" over IPv6 (electron/loopbackGuard.js).
let ipv6LoopbackServer = null;
// The embedded server runs in this process and can't import Electron, so the
// screen-recording permission (needed by "what's on my screen") is offered on
// globalThis. app/api/screen-capture/route.ts reads it.
if (process.platform === 'darwin') {
  globalThis.__marvenScreenAccess = () => systemPreferences.getMediaAccessStatus('screen');
}
const { withAppCsp } = require('./appCsp');
const { createCompanion } = require('./companion');
const { createNativeStt } = require('./stt/host');
const { createNotch } = require('./notch');
const { appMenuTemplate } = require('./appMenu');
const { startShellPath } = require('./shellPath');
const { createUpdateStatus } = require('./updateStatus');
const { createSettingsFile } = require('./settingsFile');
const projectServer = require('./projectServer');
const linuxDisplay = require('./linuxDisplay');
const { projectFolderInside, sanitizeThreadMessages, sanitizeOpenMode, sanitizeOpenOptions, sanitizeHandOffAck, sanitizeSettingsPage } = require('./companionGuards');

const isDev = !app.isPackaged;
// Where Marven's own UI and API are served (next dev in development, the
// embedded standalone server otherwise).
const APP_PORT = isDev ? 3000 : 47891;
// Per-launch secret every /api/* request must carry (see electron/apiToken.js
// and middleware.ts). Production only: in dev `next dev` is a separate process
// that never sees this value, so the server skips the check there.
const API_TOKEN = isDev ? null : createApiToken();

// ── Single instance ──────────────────────────────────────────────────────────
// A second copy would share the same userData (settings.json, the Chromium
// profile) and, in production, try to start a second embedded server on the
// fixed port. Take the lock before anything touches userData or ports; if
// another instance holds it, that instance gets 'second-instance' (handled
// below) and this one exits without doing any work. Note: in dev the userData
// dir is "marven" and packaged it is "Marven" — the same folder on macOS's
// case-insensitive filesystem — so a dev run and the installed app also
// exclude each other.
if (!app.requestSingleInstanceLock()) {
  app.quit();
  return; // CommonJS module scope: stop evaluating the rest of main.js.
}

// Every IPC channel registered in this file answers only Marven's own pages:
// the top-level frame of a window showing the app origin. A window made to
// navigate elsewhere keeps its preload, so this is checked per message.
const ipc = {
  handle(channel, fn) {
    ipcMain.handle(channel, (event, ...args) => {
      if (!isTrustedIpcSender(event, APP_PORT)) throw new Error('Not allowed');
      return fn(event, ...args);
    });
  },
  on(channel, fn) {
    ipcMain.on(channel, (event, ...args) => {
      if (isTrustedIpcSender(event, APP_PORT)) fn(event, ...args);
    });
  },
};

// ── Log capture (for "Report a problem") ─────────────────────────────────────
// Every main-process console.* call, plus renderer warnings/errors (wired in
// createWindow), lands in a redacted ring buffer and userData/logs/main.log.
// The renderer reads the buffer through the 'get-recent-logs' IPC below.
const os = require('os');
const { createLogCapture, patchConsole, rendererConsoleEntry } = require('./logCapture');
const { redactLines } = require('./redact');
const logCapture = createLogCapture({
  getDir: () => path.join(app.getPath('userData'), 'logs'),
  homeDir: os.homedir(),
});
patchConsole(logCapture);

// The embedded Next.js server runs in this process too. Log stray errors (so
// "Report a problem" and main.log include them) instead of letting Electron
// show its modal "A JavaScript error occurred in the main process" box, and
// keep a rejected promise from going unnoticed.
process.on('uncaughtException', (err) => {
  console.error('[Marven] Uncaught exception in the main process:', err && err.stack ? err.stack : err);
});
process.on('unhandledRejection', (reason) => {
  console.error('[Marven] Unhandled promise rejection in the main process:', reason && reason.stack ? reason.stack : reason);
});

// ── Linux: XWayland while Mini Me is on ──────────────────────────────────────
// Under native Wayland, Mini Me can't move (setPosition/setBounds are ignored)
// and click-through isn't reliable; under XWayland both work. The display
// backend is picked before this script runs (appendSwitch is too late), so
// relaunch once with --ozone-platform=x11 on the real command line. The
// decision and its guards are in linuxDisplay.js. A marker file in userData
// is written before relaunching and removed once the relaunched process is
// ready; if it is still there at the next start, that process died early and
// this launch stays on native Wayland (Settings → Mini Me says so).
// readStoredSettings works before ready: it only needs app.getPath('userData').
function xwaylandMarkerPath() {
  return path.join(app.getPath('userData'), 'xwayland-relaunch.pending');
}

function removeXWaylandMarker() {
  try { fs.rmSync(xwaylandMarkerPath(), { force: true }); } catch (err) {
    console.warn('[Marven] Could not remove the XWayland relaunch marker:', err && err.message);
  }
}

/** Arrange a relaunch under XWayland (the caller quits). False if the marker can't be written: no relaunch then. */
function relaunchIntoXWayland() {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(xwaylandMarkerPath(), new Date().toISOString());
  } catch (err) {
    console.warn('[Marven] Not relaunching under XWayland: could not write the relaunch marker:', err && err.message);
    return false;
  }
  process.env[linuxDisplay.RELAUNCH_ENV] = '1'; // inherited by the relaunched process
  app.relaunch(linuxDisplay.xwaylandRelaunchOptions({
    argv: process.argv,
    env: process.env,
    isPackaged: app.isPackaged,
    execPath: process.execPath,
  }));
  return true;
}

const relaunchedIntoXWayland = process.env[linuxDisplay.RELAUNCH_ENV] === '1';
const linuxStartup = process.platform === 'linux'
  ? linuxDisplay.xwaylandStartup({
    platform: process.platform,
    argv: process.argv,
    env: process.env,
    exists: (p) => fs.existsSync(p),
    miniMeEnabled: !!readStoredSettings().miniMeEnabled,
    markerLeft: fs.existsSync(xwaylandMarkerPath()),
  })
  : { relaunch: false, xwaylandFailed: false, needsRestart: false };
// Read once; don't leak it into terminals and agent processes started from here.
delete process.env[linuxDisplay.RELAUNCH_ENV];
if (linuxStartup.xwaylandFailed) {
  removeXWaylandMarker();
  console.warn('[Marven] The XWayland relaunch exited before it was ready: staying on native Wayland for this launch (Mini Me can\'t move here).');
}
if (linuxStartup.relaunch) {
  console.log('[Marven] Mini Me is on in a Wayland session: restarting under XWayland (--ozone-platform=x11) so it can move and be clicked. Set MARVEN_NATIVE_WAYLAND=1 to stay on native Wayland.');
  if (relaunchIntoXWayland()) {
    app.exit(0);
    return; // CommonJS module scope: stop evaluating the rest of main.js.
  }
  linuxStartup.needsRestart = false; // a restart wouldn't get further
}

// Fix PATH for GUI-launched apps. When users launch Marven from Finder/Dock,
// Electron inherits a minimal PATH that's missing /opt/homebrew/bin, /usr/local/bin,
// nvm dirs, etc. — so `npm`, `node`, `yarn`, etc. aren't found and the agent's
// run_command fails to start dev servers. The user's login shell knows the real
// PATH, but asking it takes 1-3 s, so it answers in the background while the
// rest starts (electron/shellPath.js).
const shellPath = startShellPath({ cacheFile: path.join(app.getPath('userData'), 'shell-path.json') });

function waitForPort(port, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    function attempt() {
      const sock = net.createConnection({ port, host: '127.0.0.1' });
      sock.once('connect', () => { sock.destroy(); resolve(true); });
      sock.once('error', () => {
        sock.destroy();
        if (Date.now() < deadline) setTimeout(attempt, 200);
        else resolve(false);
      });
    }
    attempt();
  });
}

// Short: the server is usually up within half a second, and the window waits for it.
const HEALTH_RETRY_MS = 25;

function waitForHealth(port, healthSecret, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    function attempt() {
      // A fresh nonce each try; the secret itself is never sent, so whoever
      // answers on the port learns nothing (electron/loopbackGuard.js).
      const nonce = createNonce();
      const req = http.get({
        hostname: '127.0.0.1',
        port,
        path: '/api/health',
        timeout: 1000,
        headers: { [HEALTH_NONCE_HEADER]: nonce },
      }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { if (body.length < 4096) body += chunk; });
        res.on('end', () => {
          let proof = null;
          try { proof = JSON.parse(body).proof; } catch { /* not ours */ }
          if (res.statusCode === 200 && isValidHealthProof(healthSecret, nonce, proof)) {
            resolve(true);
          } else if (Date.now() < deadline) {
            setTimeout(attempt, HEALTH_RETRY_MS);
          } else {
            resolve(false);
          }
        });
      });
      req.on('error', () => {
        if (Date.now() < deadline) setTimeout(attempt, HEALTH_RETRY_MS);
        else resolve(false);
      });
      req.on('timeout', () => req.destroy());
    }
    attempt();
  });
}

function startNextServer() {
  if (isDev) return Promise.resolve();
  const serverDir = path.join(process.resourcesPath, 'nextjs-server');
  const serverScript = path.join(serverDir, 'server.js');

  if (!fs.existsSync(serverScript)) {
    dialog.showErrorBox('Startup Error', `Server not found:\n${serverScript}`);
    return Promise.reject(new Error('Server not found'));
  }

  // Run the Next.js standalone server inside the Electron main process.
  // This avoids spawning an unsigned child binary (which macOS blocks on arm64).
  const PORT = APP_PORT;
  const healthToken = crypto.randomBytes(32).toString('hex');
  process.env.MARVEN_VERSION = app.getVersion();
  process.env.PORT = String(PORT);
  process.env.HOSTNAME = '127.0.0.1';
  process.env.NODE_ENV = 'production';
  process.env.MARVEN_HEALTH_TOKEN = healthToken;
  // middleware.ts rejects every /api/* request without this token. Must be set
  // before the server is required below.
  process.env.MARVEN_API_TOKEN = API_TOKEN;
  // Lets the embedded API server read persisted settings (e.g. the agent
  // safety profile) from the same file the main process manages.
  process.env.MARVEN_USER_DATA = app.getPath('userData');

  const portTaken = () => {
    dialog.showErrorBox(
      'Startup Error',
      `Another program is using port ${PORT}, which Marven needs for its local server.\n\n` +
        'Quit that program (or restart your computer) and open Marven again.',
    );
    const err = new Error(`Port ${PORT} is in use`);
    err.alreadyReported = true;
    return Promise.reject(err);
  };

  // Claim the port on both loopbacks before the server starts. If another
  // program already holds either one, it could answer in Marven's place, so
  // refuse to start rather than load its page (electron/loopbackGuard.js).
  const claimPort = probePort(PORT, '127.0.0.1').then((v4) => {
    if (v4 === 'in-use') return false;
    return claimIpv6Loopback(PORT).then((v6) => {
      if (v6.server) ipv6LoopbackServer = v6.server;
      return v6.ok;
    });
  });

  const loadServer = claimPort.then((claimed) => claimed ? new Promise((resolve, reject) => {
    setImmediate(() => {
      try {
        require(serverScript);
        resolve();
      } catch (err) {
        console.error('[Marven] Server failed to start:', err.message);
        reject(err);
      }
    });
  }) : 'port-taken');

  return loadServer
    .then((loaded) => loaded === 'port-taken' ? 'port-taken' : waitForHealth(PORT, healthToken))
    .then((healthy) => {
      if (healthy === 'port-taken') return portTaken();
      if (!healthy) throw new Error('Server health check failed');
      return true;
    })
    .catch((err) => {
      if (err && err.alreadyReported) throw err;
      dialog.showErrorBox('Startup Error', `The local Marven server could not be verified.\n${err instanceof Error ? err.message : String(err)}`);
      throw err;
    });
}

// ── Load icons from buffer (more reliable than createFromPath with spaces in path) ──
function loadIcon(filename, scaleFactor = 1) {
  try {
    const buf = fs.readFileSync(path.join(__dirname, 'assets', filename));
    return nativeImage.createFromBuffer(buf, { scaleFactor });
  } catch {
    return nativeImage.createEmpty();
  }
}

const APP_ICON  = loadIcon(process.platform === 'win32' ? 'icon-win.png' : 'icon.png', 2);   // 512×512 dark background (@2x)
const TRAY_ICON = loadIcon('tray.png', 2);   // 44×44 → rendered at 22×22 on Retina

// ── Required for Web Speech API (SpeechRecognition) in Electron ────────────────
app.commandLine.appendSwitch('enable-features', 'WebSpeechAPI');
app.commandLine.appendSwitch('disable-features', 'AudioServiceOutOfProcess');
app.commandLine.appendSwitch('unsafely-treat-insecure-origin-as-secure', 'http://localhost:3000');

let mainWindow = null;
let tray = null;
let companion = null;
let isQuitting = false;
let updateReady = false;
const updateStatus = createUpdateStatus((status) => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update-status', status);
});
const UPDATE_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;
// Unsaved-edits guard. `unsavedCheckPassed` is set once the user has agreed to
// quit (or nothing was unsaved); `skipUnsavedCheck` marks quits that must not
// be blocked by a dialog (installing an update, a signal, an XWayland relaunch).
let unsavedCheckPassed = false;
let skipUnsavedCheck = false;
let unsavedCheckInFlight = null;

/** Ask the renderer which files have edits not saved to disk. */
async function unsavedFilesInMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return [];
  try {
    const files = await Promise.race([
      mainWindow.webContents.executeJavaScript(
        'typeof window.__marvenUnsavedFiles === "function" ? window.__marvenUnsavedFiles() : []',
      ),
      // A hung renderer must never make the app impossible to quit.
      new Promise((resolve) => setTimeout(() => resolve([]), 1500)),
    ]);
    return Array.isArray(files) ? files.filter((f) => typeof f === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Let the window finish saving conversations and agent threads to SQLite before it goes away.
 * Its unload-time save is a keepalive request capped at 64 KB, so a large
 * change could otherwise wait until the next launch. Never blocks for long.
 */
async function flushConversationsInMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    await Promise.race([
      mainWindow.webContents.executeJavaScript(
        'Promise.allSettled([window.__marvenFlushConversations?.(), window.__marvenFlushAgentSessions?.()]).then(() => true)',
      ),
      new Promise((resolve) => setTimeout(resolve, 2000)),
    ]);
  } catch {
    /* the keepalive save and localStorage still cover it */
  }
}

/** Resolves true when it's fine to quit/close (nothing unsaved, or the user said so). */
function confirmDiscardUnsaved() {
  if (unsavedCheckInFlight) return unsavedCheckInFlight;
  unsavedCheckInFlight = (async () => {
    const files = await unsavedFilesInMainWindow();
    if (files.length === 0 || !mainWindow || mainWindow.isDestroyed()) {
      await flushConversationsInMainWindow();
      return true;
    }
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    const shown = files.slice(0, 10).join('\n') + (files.length > 10 ? `\n…and ${files.length - 10} more` : '');
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      buttons: ['Cancel', 'Quit Anyway'],
      defaultId: 0,
      cancelId: 0,
      message: files.length === 1
        ? 'You have unsaved changes in 1 file.'
        : `You have unsaved changes in ${files.length} files.`,
      detail: `${shown}\n\nChanges that haven't been saved to disk may be lost.`,
    });
    if (response === 1) await flushConversationsInMainWindow();
    return response === 1;
  })().finally(() => {
    unsavedCheckInFlight = null;
  });
  return unsavedCheckInFlight;
}

// ── Persistent settings (userData/settings.json) ─────────────────────────────
function settingsPath() {
  return path.join(app.getPath('userData'), 'settings.json');
}

// Default values applied for keys missing from the user's settings.json.
// New settings (e.g. inline-completion knobs) live alongside existing flags
// like `liteAgentMode` and `codebaseIndexEnabled`.
const SETTINGS_DEFAULTS = {
  miniMeLook: null,
  inlineCompletionsEnabled: false,
  inlineCompletionProvider: 'ollama',
  inlineCompletionModel: '',
  inlineCompletionDebounceMs: 350,
  agentAutoVerifyEnabled: false,
  agentAutoVerifyCommands: '',
  agentAutoFixEnabled: true,
  voiceTtsProvider: 'system',
  elevenLabsVoiceId: 'JBFqnCBsd6RMkjVDRZzb',
  elevenLabsModel: 'eleven_flash_v2_5',
  agentSafetyProfile: 'ask-before-write',
  agentModelFallbacks: [],
  workspaceTrustRequired: true,
  indexExcludePatterns: '',
  browserSearchEngine: 'brave',
  miniMeEnabled: false,
  miniMeHotkey: 'CommandOrControl+Shift+Space',
  miniMeSpeak: true,
  miniMeScale: 3,
  miniMeActivity: 'lively',
  miniMeSpeed: 'normal',
  // What happens when Mini Me is dropped away from the Dock: 'stay' (perch) or 'dock' (fall back). Validated in companionPlacement.dropMode.
  miniMeDrop: 'stay',
  miniMePersonality: 'playful',
  miniMeSleepMinutes: 5,
  miniMeWakeWord: false,
  // Where Mini Me creates new projects (a leading ~ is the home folder).
  miniMeProjectsDir: '~/Marven Projects',
  miniMePosition: null,
};

const SECRET_SETTING_KEYS = [
  'groqApiKey',
  'nimApiKey',
  'openrouterApiKey',
  'openaiApiKey',
  'anthropicApiKey',
  'elevenLabsApiKey',
];
const { MASKED_SECRET, resolveSecretForSave } = require('./settingsSecrets');
const { createSecretStore } = require('./secretStore');
const { allowMicrophone } = require('./micPermission');
const { createSileroVad, FRAME_SAMPLES: VAD_FRAME_SAMPLES } = require('./vad/sileroVad');

// API keys are encrypted with safeStorage's async API (electron/secretStore.js):
// decrypted once at startup (secretStore.init in app.whenReady), then read
// synchronously from memory.
const secretStore = createSecretStore(safeStorage);

function canEncryptSettings() {
  return secretStore.isAvailable();
}

function decryptSetting(value) {
  return secretStore.read(value);
}

const settingsFile = createSettingsFile(settingsPath);

function readStoredSettings() {
  return settingsFile.read();
}

/** Throws when the settings couldn't be saved; the user is told as well. */
function writeStoredSettings(settings) {
  try {
    settingsFile.write(settings);
  } catch (err) {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('settings-problem');
    throw err;
  }
}

/** Persist only the Mini Me position, leaving everything else (and the encrypted keys) as stored. */
function saveCompanionPosition(position) {
  if (!position || typeof position !== 'object') return;
  try {
    settingsFile.write({ ...readStoredSettings(), miniMePosition: position });
  } catch {
    // Logged by settingsFile; not worth interrupting anyone for.
    settingsFile.takeProblem();
  }
}

function loadSettings() {
  const stored = readStoredSettings();
  const settings = { ...SETTINGS_DEFAULTS, ...stored };
  // miniMeWalk (boolean) was replaced by miniMeActivity: "walk off" meant "stays put".
  if (stored.miniMeActivity === undefined && stored.miniMeWalk === false) settings.miniMeActivity = 'still';
  delete settings.miniMeWalk;
  // Plaintext keys are encrypted at startup (secretStore.init), not here.
  for (const key of SECRET_SETTING_KEYS) settings[key] = decryptSetting(stored[key]);
  return settings;
}

// Saves run one at a time: encrypting a key is async, and two overlapping
// saves would each write the file from the state they started with.
let settingsWriteChain = Promise.resolve();

/** Saves settings (merged into what's stored) and resolves with the full settings. */
function persistSettings(settings) {
  const run = settingsWriteChain.then(() => persistSettingsNow(settings));
  settingsWriteChain = run.catch(() => {});
  return run;
}

async function persistSettingsNow(settings) {
  const incomingSettings = settings && typeof settings === 'object' ? settings : {};
  // New keys are encrypted first (async). Everything after this runs without
  // awaiting, so the file is read and written in one go and nothing written
  // meanwhile (the Mini Me position) is lost.
  const encrypted = new Map();
  for (const key of SECRET_SETTING_KEYS) {
    const v = incomingSettings[key];
    if (typeof v === 'string' && v.trim() && v.trim() !== MASKED_SECRET) {
      encrypted.set(v.trim(), await secretStore.encrypt(v.trim()));
    }
  }
  const current = loadSettings();
  const storedRaw = readStoredSettings();
  const next = { ...current, ...incomingSettings };
  const stored = { ...next };
  for (const key of SECRET_SETTING_KEYS) {
    // Untouched secrets keep their raw stored value — never re-encrypt a value
    // we couldn't decrypt (that would write '' and erase the key).
    const resolved = resolveSecretForSave({
      incoming: incomingSettings[key],
      storedRaw: storedRaw[key],
      decrypted: current[key],
      encrypt: (value) => encrypted.get(value) ?? value,
    });
    next[key] = resolved.value;
    stored[key] = resolved.stored;
  }
  writeStoredSettings(stored);
  return next;
}

function publicSettings(settings) {
  const result = { ...settings };
  for (const key of SECRET_SETTING_KEYS) {
    const configured = typeof settings[key] === 'string' && settings[key].length > 0;
    result[key] = configured ? MASKED_SECRET : '';
    result[`${key}Configured`] = configured;
  }
  result.settingsSecretsEncrypted = canEncryptSettings();
  return result;
}

function applySettings(settings) {
  const setEnv = (name, value) => {
    const trimmed = typeof value === 'string' ? value.trim() : value;
    if (trimmed) process.env[name] = String(trimmed);
    else delete process.env[name];
  };
  setEnv('GROQ_API_KEY', settings.groqApiKey);
  setEnv('OLLAMA_URL', settings.ollamaUrl);
  setEnv('NIM_API_KEY', settings.nimApiKey);
  setEnv('OPENROUTER_API_KEY', settings.openrouterApiKey);
  setEnv('OPENAI_API_KEY', settings.openaiApiKey);
  setEnv('ANTHROPIC_API_KEY', settings.anthropicApiKey);
  setEnv('LM_STUDIO_URL', settings.lmStudioUrl);
  setEnv('LLAMA_SERVER_URL', settings.llamaServerUrl);
  setEnv('ELEVENLABS_API_KEY', settings.elevenLabsApiKey);
  setEnv('ELEVENLABS_TTS_PROVIDER', settings.voiceTtsProvider);
  setEnv('ELEVENLABS_VOICE_ID', settings.elevenLabsVoiceId);
  setEnv('ELEVENLABS_MODEL', settings.elevenLabsModel);
}

// In-app browser (chat panel): native WebContentsViews, see electron/browser/.
const inAppBrowser = createBrowserManager({
  dir: path.join(app.getPath('userData'), 'browser'),
  getWindow: () => mainWindow,
  appPort: APP_PORT,
});
registerBrowserIpc(inAppBrowser, () => mainWindow);
// Only a plain id is needed here, so read the file directly (no secret decryption before ready).
inAppBrowser.setSearchEngine(readStoredSettings().browserSearchEngine);

ipc.handle('get-settings', () => publicSettings(loadSettings()));
// Asked for when the window opens and after a 'settings-problem' message.
ipc.handle('take-settings-problem', () => settingsFile.takeProblem());
ipc.handle('save-settings', async (_, settings) => {
  // The main process owns the Mini Me position; the renderer may not overwrite it.
  let incoming = settings;
  if (incoming && typeof incoming === 'object') {
    incoming = { ...incoming };
    delete incoming.miniMePosition;
    // Only the native confirmation below (mcp-trust) may add trusted commands.
    delete incoming.trustedMcpCommands;
  }
  const next = await persistSettings(incoming);
  applySettings(next);
  inAppBrowser.setSearchEngine(next.browserSearchEngine);
  if (companion) companion.applySettings(next);
  return publicSettings(next);
});
// MCP servers run a shell command. The renderer can ask to run one, but only
// the user can approve it, in a native dialog no page script can click
// through. /api/mcp then starts only commands on this list.
ipc.handle('mcp-trust', async (event, command) => {
  if (typeof command !== 'string' || !command.trim() || command.length > 2000) return false;
  const current = loadSettings();
  const trusted = Array.isArray(current.trustedMcpCommands) ? current.trustedMcpCommands : [];
  if (trusted.includes(command)) return true;
  const owner = BrowserWindow.fromWebContents(event.sender) || mainWindow;
  const { response } = await dialog.showMessageBox(owner, {
    type: 'warning',
    buttons: ['Cancel', 'Trust and run'],
    defaultId: 0,
    cancelId: 0,
    message: 'Run this MCP server?',
    detail: `Marven will run this command on your computer:\n\n${command}\n\nOnly continue if you added it yourself and trust where it came from.`,
  });
  if (response !== 1) return false;
  await persistSettings({ trustedMcpCommands: [...trusted, command] });
  return true;
});
// Neural speech detection for the wake word (electron/vad/sileroVad.js). Each
// window streams its own 32 ms frames; the model's state is kept per window.
const vad = createSileroVad();
ipc.handle('vad:warm', () => vad.warm());
ipc.handle('vad:frame', (event, samples) => {
  const frame = samples instanceof Float32Array ? samples : null;
  if (!frame || frame.length !== VAD_FRAME_SAMPLES) throw new Error('Bad VAD frame');
  return vad.frame(`wc${event.sender.id}`, frame);
});
ipc.on('vad:reset', (event) => vad.reset(`wc${event.sender.id}`));

ipc.handle('companion-status', () =>
  companion ? companion.status() : { visible: false, hotkeyOk: true, hotkeyReason: null, unavailable: false, wakeWord: false, needsRestartForLinux: false, xwaylandFailed: false });

// Settings → Mini Me's "Restart now" (main frame of Marven's own window only):
// relaunch under XWayland when Mini Me is waiting for it.
ipc.handle('mini-me:relaunch-xwayland', (event) => {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return false;
  if (!event.senderFrame || event.senderFrame !== mainWindow.webContents.mainFrame) return false;
  if (!companion || !companion.status().needsRestartForLinux) return false;
  if (!linuxDisplay.canUseXWayland({ platform: process.platform, argv: process.argv, env: process.env, exists: (p) => fs.existsSync(p) })) return false;
  console.log('[Marven] Restarting under XWayland for Mini Me (Settings → Restart now).');
  if (!relaunchIntoXWayland()) return false;
  isQuitting = true;
  skipUnsavedCheck = true;
  app.quit();
  return true;
});

function fromCompanionWindow(event) {
  return !!companion && companion.webContentsId() === event.sender.id;
}

// Hand-offs waiting for the main window to say it took them: id → settle.
const pendingHandOffs = new Map();
let handOffSeq = 0;
const HANDOFF_ACK_MS = 3000;

// Resolves { ok: true } only once the main window has received and accepted
// the thread (it answers on companion-open-thread:ack); otherwise
// { ok: false, reason } — "busy" from the page, "refused" by the checks here,
// "unavailable" with no ready main window, "timeout" with no answer in time.
ipc.handle('companion:open-in-marven', async (event, messages, mode, options) => {
  if (!fromCompanionWindow(event)) return { ok: false, reason: 'refused' };
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isLoading()) return { ok: false, reason: 'unavailable' };
  const safe = sanitizeThreadMessages(messages);
  if (!safe) return { ok: false, reason: 'refused' };
  const openMode = sanitizeOpenMode(mode);
  // A project Mini Me made: only a folder inside the projects folder is passed
  // on, and the Agent starts by itself only on such a folder that is still empty.
  const extras = sanitizeOpenOptions(options, openMode, loadSettings().miniMeProjectsDir, {
    home: os.homedir(),
    realpath: fs.realpathSync.native,
    lstat: fs.lstatSync,
    readdir: (p) => fs.readdirSync(p),
  });
  if (!extras) return { ok: false, reason: 'refused' };
  const id = `handoff-${Date.now()}-${++handOffSeq}`;
  const target = mainWindow;
  const result = await new Promise((resolve) => {
    const timer = setTimeout(() => settle({ ok: false, reason: 'timeout' }), HANDOFF_ACK_MS);
    function settle(answer) {
      clearTimeout(timer);
      pendingHandOffs.delete(id);
      resolve(answer);
    }
    pendingHandOffs.set(id, settle);
    target.webContents.send('companion-open-thread', { id, messages: safe, mode: openMode, ...extras });
  });
  if (result.ok && !target.isDestroyed()) {
    if (target.isMinimized()) target.restore();
    target.show();
    target.focus();
  }
  return result;
});

// Which of Mini Me's projects are still there: their real paths, null for the rest.
ipc.handle('companion-project-folders', (event, roots) => {
  if (!fromMainFrame(event) || !Array.isArray(roots)) return [];
  const { miniMeProjectsDir } = loadSettings();
  return roots.map((root) =>
    projectFolderInside(root, miniMeProjectsDir, { home: os.homedir(), realpath: fs.realpathSync.native, lstat: fs.lstatSync }));
});

// The main window's answer to a hand-off (main frame of Marven's own window only).
ipc.on('companion-open-thread:ack', (event, ack) => {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return;
  if (!event.senderFrame || event.senderFrame !== mainWindow.webContents.mainFrame) return;
  const settle = ack && typeof ack === 'object' && typeof ack.id === 'string' ? pendingHandOffs.get(ack.id) : undefined;
  if (settle) settle(sanitizeHandOffAck(ack));
});

ipc.on('companion:open-settings', (event, page) => {
  if (!fromCompanionWindow(event) || !mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.show();
  mainWindow.focus();
  mainWindow.webContents.send('companion-open-settings', { page: sanitizeSettingsPage(page) });
});
// Native speech-to-text (transcribe.cpp, Handy's engine) in a utility process.
// Marven's own window (main frame) and Mini Me both transcribe voice.
const nativeStt = createNativeStt({
  modelsDir: path.join(app.getPath('userData'), 'stt-models'),
  utilityProcess,
  isAllowedSender: (event) => {
    if (fromCompanionWindow(event)) return true;
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return false;
    return !!event.senderFrame && event.senderFrame === mainWindow.webContents.mainFrame;
  },
});
nativeStt.registerIpc(ipcMain);

// Notch indicator (macOS, Windows): voice progress while the main window is out of sight.
function fromMainFrame(event) {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return false;
  return !!event.senderFrame && event.senderFrame === mainWindow.webContents.mainFrame;
}
const notch = createNotch({
  appPort: APP_PORT,
  getMainWindow: () => mainWindow,
  // `agentWaits`: to the conversation whose agent needs an answer.
  onOpen: (agentWaits) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    if (agentWaits) mainWindow.webContents.send('companion-review-agent');
  },
  onStop: () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('notch-stop');
  },
  onAnswer: (answer) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('notch-answer', answer);
  },
});
notch.registerIpc(ipcMain);
ipc.on('notch:update', (event, status) => {
  if (!fromMainFrame(event)) return;
  notch.update(status);
});
// Settings is testing the microphone: Mini Me, who would hear "Hey Marven" too, waits.
ipc.on('voice:testing-microphone', (event, on) => {
  if (fromMainFrame(event) && companion) companion.setMainUsesMic(on);
});
// Why the microphone stays silent, and where to change that. 'unknown' where the system doesn't say.
ipc.handle('voice:microphone-access', () =>
  process.platform === 'linux' ? 'unknown' : systemPreferences.getMediaAccessStatus('microphone'));
const MIC_SETTINGS = {
  win32: { privacy: 'ms-settings:privacy-microphone', sound: 'ms-settings:sound' },
  darwin: {
    privacy: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
    sound: 'x-apple.systempreferences:com.apple.preference.sound?input',
  },
}[process.platform];
ipc.handle('voice:open-microphone-settings', async (_event, page) => {
  const url = MIC_SETTINGS && MIC_SETTINGS[page === 'sound' ? 'sound' : 'privacy'];
  if (url) await shell.openExternal(url);
});
// The agent is waiting for an answer: Mini Me's box says so, and its Review button shows the conversation.
ipc.on('companion-agent-waiting', (event, waiting) => {
  if (fromMainFrame(event) && companion) companion.setAgentWaiting(waiting);
});
ipc.on('companion:review-agent', (event) => {
  if (!fromCompanionWindow(event) || !mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  mainWindow.webContents.send('companion-review-agent');
});
// "Approve", said to Mini Me: Marven's window checks that it is still the call that waits.
ipc.on('companion:answer-agent', (event, id, accept) => {
  if (!fromCompanionWindow(event) || !companion || !companion.isAgentWaitingFor(id) || typeof accept !== 'boolean') return;
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('companion-answer-agent', { id, accept });
});
ipc.on('companion:misheard-for-agent', (event, id, text) => {
  if (!fromCompanionWindow(event) || !companion || !companion.isAgentWaitingFor(id) || typeof text !== 'string') return;
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('companion-misheard', { id, text: text.slice(0, 120) });
});
ipc.on('voice:set-background-listening', (event, on) => {
  if (fromMainFrame(event)) mainWindow.webContents.setBackgroundThrottling(!on);
});

ipc.handle('get-version', () => app.getVersion());
// Recent log lines for the "Report a problem" preview. Only Marven's own
// window (main frame) may read them; lines are redacted again on the way out.
ipc.handle('get-recent-logs', (event) => {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return [];
  if (!event.senderFrame || event.senderFrame !== mainWindow.webContents.mainFrame) return [];
  return redactLines(logCapture.recent(), { homeDir: os.homedir() });
});
// checkForUpdates() rejects on network errors; the 'error' event already
// reports them to the window, so only log here.
function checkForUpdatesSafely() {
  try {
    const pending = autoUpdater.checkForUpdates();
    if (pending && typeof pending.catch === 'function') {
      pending.catch((err) => console.warn('[Marven] Update check failed:', err && err.message ? err.message : err));
    }
  } catch (err) {
    console.warn('[Marven] Update check failed:', err && err.message ? err.message : err);
  }
}
ipc.handle('check-for-updates', () => {
  if (isDev) return { status: 'dev' };
  checkForUpdatesSafely();
  return { status: 'checking' };
});
ipc.handle('get-update-status', () => updateStatus.current());
async function installUpdate() {
  if (!updateReady) return { ok: false, error: 'No verified update is ready.' };
  // Restarting closes the editor too: ask about unsaved files first.
  if (!(await confirmDiscardUnsaved())) return { ok: false, error: 'cancelled' };
  // quitAndInstall closes the windows before app.quit() runs, so the
  // hide-on-close handler must already know this is a real quit.
  isQuitting = true;
  skipUnsavedCheck = true;
  // Silent, then open again: otherwise Windows shows the whole setup wizard for
  // every update. macOS and Linux have no installer window and ignore this.
  autoUpdater.quitAndInstall(true, true);
  return { ok: true };
}
ipc.handle('install-update', installUpdate);

// ── LSP (Language Server Protocol) ───────────────────────────────────────────
const { LspManager } = require('./lsp/lspManager');
const lspManager = new LspManager();

function broadcastToAllWindows(channel, payload) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
  }
}

lspManager.on('notification', (n) => broadcastToAllWindows('lsp-notification', n));
lspManager.on('install-status', (s) => broadcastToAllWindows('lsp-status', { kind: 'install', ...s }));
lspManager.on('server-exit', (e) => broadcastToAllWindows('lsp-status', { kind: 'server-exit', ...e }));
lspManager.on('stderr', (s) => broadcastToAllWindows('lsp-status', { kind: 'stderr', ...s }));

ipc.handle('lsp-ensure', async (_event, languageId) => {
  return lspManager.ensure(languageId);
});

ipc.handle('lsp-open-session', async (_event, opts) => {
  return lspManager.openSession(opts);
});

ipc.handle('lsp-close-session', async (_event, sessionId) => {
  await lspManager.closeSession(sessionId);
  return { ok: true };
});

ipc.on('lsp-did-change', (_event, { sessionId, payload }) => {
  try { lspManager.didChange(sessionId, payload); }
  catch (err) { console.error('[Marven] lsp didChange:', err && err.message); }
});

ipc.handle('lsp-request', async (_event, { sessionId, method, params }) => {
  try {
    return { ok: true, result: await lspManager.request(sessionId, method, params) };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
});

// ── Codebase Indexing ────────────────────────────────────────────────────────
// Moved out of Electron main into Next.js API routes under /api/index/*.
// Electron main cannot dynamically import the TypeScript modules under
// `lib/index/` at runtime, so the previous IndexerHost silently failed in
// production. The renderer now talks to the routes directly via
// `lib/index/client.ts`. See `app/api/index/` for the new server.

ipc.handle('lsp-restart', async (_event, languageId) => {
  return lspManager.restart(languageId);
});

// ── Tray icon — dedicated transparent PNG, set as template so macOS renders
//    it correctly in both light and dark menu bars ─────────────────────────────
function buildTrayIcon() {
  const img = TRAY_ICON.isEmpty() ? APP_ICON.resize({ width: 22, height: 22 }) : TRAY_ICON;
  img.setTemplateImage(true);
  return img;
}

function createWindow() {
  const windowOptions = {
    width: 1300,
    height: 880,
    minWidth: 900,
    minHeight: 640,
    frame: false,
    backgroundColor: '#181818',
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      preload: path.join(__dirname, 'preload.js'),
      // Chromium's built-in PDF viewer (the editor's PDF preview). Electron
      // has no other plugins.
      plugins: true,
    },
  };

  // macOS-specific options
  if (process.platform === 'darwin') {
    windowOptions.titleBarStyle = 'hidden';
    windowOptions.trafficLightPosition = { x: 16, y: 16 };
    windowOptions.vibrancy = 'under-window';
    windowOptions.visualEffectState = 'active';
  }

  if (!APP_ICON.isEmpty()) windowOptions.icon = APP_ICON;
  mainWindow = new BrowserWindow(windowOptions);
  notch.watchMainWindow(mainWindow);
  // A test that was running went with the page.
  mainWindow.webContents.on('did-navigate', () => { if (companion) companion.setMainUsesMic(false); });
  inAppBrowser.attachWindow(mainWindow);

  // Renderer warnings/errors go into the same log buffer as the main process.
  mainWindow.webContents.on('console-message', (...args) => {
    const entry = rendererConsoleEntry(...args);
    if (entry) logCapture.push(entry.level, 'renderer', [entry.text]);
  });

  const appPort = APP_PORT;
  mainWindow.loadURL(`http://localhost:${appPort}`);

  // Retry if server wasn't ready yet — capped, and never overlapping: an
  // uncapped loop would retry forever (and double-fire) if the embedded
  // server is permanently broken.
  let loadRetries = 0;
  let loadRetryTimer = null;
  const MAX_LOAD_RETRIES = 20;
  mainWindow.webContents.on('did-fail-load', (_event, code, desc, url, isMainFrame) => {
    if (!isMainFrame) return;
    if (loadRetries >= MAX_LOAD_RETRIES) {
      if (loadRetries === MAX_LOAD_RETRIES) {
        loadRetries++; // report once
        console.error('[Marven] Giving up loading the app UI after', MAX_LOAD_RETRIES, 'attempts (last error', code, desc, ')');
        dialog.showErrorBox(
          'Marven could not start',
          `Marven's window could not reach its local server (${desc || code}).\n\n` +
            `Quit and open Marven again. If this keeps happening, the log is in:\n${path.join(app.getPath('userData'), 'logs')}`,
        );
      }
      return;
    }
    loadRetries++;
    if (loadRetryTimer) clearTimeout(loadRetryTimer);
    loadRetryTimer = setTimeout(() => {
      loadRetryTimer = null;
      if (!mainWindow || mainWindow.isDestroyed()) return;
      mainWindow.loadURL(`http://localhost:${appPort}`);
    }, 1500);
  });

  // A crashed renderer leaves a blank window: reload it, but stop after a few
  // crashes in a minute so a page that crashes on load can't loop forever.
  let rendererCrashTimes = [];
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error('[Marven] Main window renderer gone:', details.reason, 'exit code', details.exitCode);
    if (details.reason === 'clean-exit' || isQuitting) return;
    const now = Date.now();
    rendererCrashTimes = rendererCrashTimes.filter((t) => now - t < 60_000);
    rendererCrashTimes.push(now);
    if (rendererCrashTimes.length > 3) {
      dialog.showErrorBox(
        'Marven keeps crashing',
        `Marven's window crashed ${rendererCrashTimes.length} times in a minute, so it won't reload again automatically.\n\n` +
          `Quit and open Marven again. The log is in:\n${path.join(app.getPath('userData'), 'logs')}`,
      );
      return;
    }
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.reload();
    }, 500);
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());

  // Block any navigation that would take the main window away from localhost,
  // and prevent file:// URLs from opening in the system browser. External
  // http/https links are handled explicitly via the open-external IPC handler.
  mainWindow.webContents.on('will-navigate', (event, url) => {
    // Compare full origins, not a string prefix: startsWith('http://localhost:47891')
    // would also accept http://localhost:47891.evil.com/ and http://localhost:478919/.
    const appUrl = `http://localhost:${appPort}`;
    let sameOrigin = false;
    try {
      sameOrigin = new URL(url).origin === appUrl;
    } catch {
      sameOrigin = false;
    }
    if (!sameOrigin) {
      event.preventDefault();
    }
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    // Allow DevTools to open normally; block everything else from spawning a new window.
    if (url.startsWith('devtools://')) return { action: 'allow' };
    return { action: 'deny' };
  });

  // Frameless windows skip the default menu, so ⌥⌘I/F12 aren't wired. Bind
  // them explicitly so DevTools is reachable for debugging.
  mainWindow.webContents.on('before-input-event', (_event, input) => {
    if (input.type !== 'keyDown') return;
    const isToggleDevTools =
      (input.key === 'I' && input.alt && (input.meta || input.control)) ||
      input.key === 'F12';
    if (isToggleDevTools) mainWindow.webContents.toggleDevTools();
  });

  // Let the page open the microphone (it does when voice is first used, or at
  // launch if the wake word was left on; the system still asks) — but ONLY for
  // our own app origin, not for any other content that might end up loaded.
  allowMicrophone(mainWindow.webContents.session, `http://localhost:${appPort}`);

  // On macOS: hide to menu bar when closed. On Windows/Linux: quit.
  mainWindow.on('close', (e) => {
    if (process.platform === 'darwin' && !isQuitting) {
      e.preventDefault();
      mainWindow.hide();
      return;
    }
    // Windows/Linux: closing the window quits. Ask first if files have
    // unsaved edits (on macOS, quits are checked in before-quit).
    if (!unsavedCheckPassed && !skipUnsavedCheck) {
      e.preventDefault();
      confirmDiscardUnsaved().then((ok) => {
        if (!ok) {
          isQuitting = false;
          return;
        }
        unsavedCheckPassed = true;
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
      });
    }
  });

  mainWindow.on('closed', () => {
    if (loadRetryTimer) clearTimeout(loadRetryTimer);
    loadRetryTimer = null;
    mainWindow = null;
    if (process.platform !== 'darwin') app.quit();
  });
}

function triggerVoice() {
  if (companion && companion.triggerListen()) return;
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
  mainWindow.webContents.send('trigger-voice');
}

function buildTrayMenu() {
  const companionStatus = companion ? companion.status() : null;
  return Menu.buildFromTemplate([
    ...(updateReady
      ? [{ label: 'Restart to Update', click() { void installUpdate(); } }, { type: 'separator' }]
      : []),
    {
      label: 'Show Marven',
      click() {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        mainWindow.show();
        mainWindow.focus();
      },
    },
    {
      label: `Listen  (${process.platform === 'darwin' ? 'Cmd' : 'Ctrl'}+Shift+M)`,
      click() { triggerVoice(); },
    },
    {
      label: companionStatus && companionStatus.unavailable ? 'Mini Me (unavailable)' : 'Show Mini Me',
      type: 'checkbox',
      checked: !!readStoredSettings().miniMeEnabled,
      click(item) {
        void persistSettings({ miniMeEnabled: item.checked }).then((next) => {
          if (companion) companion.applySettings(next);
        }).catch(() => rebuildTrayMenu()); // not saved: show the checkbox as it still is
      },
    },
    { type: 'separator' },
    {
      label: 'Quit Marven',
      click() { isQuitting = true; app.quit(); },
    },
  ]);
}

function rebuildTrayMenu() {
  if (tray) tray.setContextMenu(buildTrayMenu());
}

function createTray() {
  try {
    const icon = buildTrayIcon();
    tray = new Tray(icon);
  } catch (err) {
    console.warn('[Marven] Could not create tray icon, falling back:', err.message);
    tray = new Tray(nativeImage.createFromDataURL(
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='
    ));
  }

  tray.setToolTip('Marven — right-click for options');

  tray.setContextMenu(buildTrayMenu());

  tray.on('click', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isVisible() && mainWindow.isFocused()) {
      mainWindow.hide();
    } else {
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

// ── IPC window controls ───────────────────────────────────────────────────────
ipc.on('window-request-attention', () => {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isFocused()) return;
  if (process.platform === 'darwin' && app.dock) app.dock.bounce('informational');
  else {
    mainWindow.flashFrame(true);
    mainWindow.once('focus', () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.flashFrame(false); });
  }
});

ipc.on('window-minimize', () => {
  if (mainWindow) mainWindow.minimize();
});

ipc.on('window-maximize', () => {
  if (mainWindow) {
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
  }
});

ipc.on('window-close', () => {
  if (!mainWindow) return;
  if (process.platform === 'darwin') {
    mainWindow.hide();
  } else {
    isQuitting = true;
    app.quit();
  }
});

function isAllowedExternalUrl(urlString) {
  if (!urlString || typeof urlString !== 'string') return false;
  const trimmed = urlString.trim();
  if (!trimmed) return false;
  let u;
  try {
    u = new URL(trimmed);
  } catch {
    return false;
  }
  const ok = ['http:', 'https:', 'mailto:'].includes(u.protocol);
  if (!ok) return false;
  return true;
}

// "Open in browser" for a page in a workspace folder (the in-app preview's
// /api/ address needs the API token, which a browser doesn't have): the folder
// is served read-only on 127.0.0.1 and the page opened there. Marven's own
// window (main frame) only.
ipc.handle('open-folder-in-browser', async (event, root, relPath) => {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return { ok: false };
  if (!event.senderFrame || event.senderFrame !== mainWindow.webContents.mainFrame) return { ok: false };
  // Only a folder the user opened in Marven. The embedded server runs in this
  // process and keeps that list on globalThis (lib/workspaceState.ts); under
  // `next dev` it lives in another process, so the check is skipped there.
  const approved = globalThis.__marvenWorkspaceRoots;
  if (!isDev && (typeof root !== 'string' || !approved || !approved.has(path.resolve(root.trim())))) {
    return { ok: false };
  }
  const base = await projectServer.urlFor(root);
  const url = base && projectServer.pageUrl(base, typeof relPath === 'string' ? relPath : '');
  if (!url) return { ok: false };
  await shell.openExternal(url);
  return { ok: true, url };
});

ipc.handle('open-external', async (_event, url, browser) => {
  if (!isAllowedExternalUrl(url)) {
    console.warn('[Marven] open-external: invalid or disallowed URL:', url);
    return { ok: false, error: 'invalid-url' };
  }
  const trimmed = String(url).trim();
  if (!browser || browser === 'default') {
    await shell.openExternal(trimmed);
    return { ok: true };
  }
  const appName = {
    chrome: 'Google Chrome',
    firefox: 'Firefox',
    safari: 'Safari',
    edge: 'Microsoft Edge',
    arc: 'Arc',
  }[browser];
  if (!appName) {
    await shell.openExternal(trimmed);
    return { ok: true };
  }
  return new Promise((resolve) => {
    // Use execFile with an argument array (no shell) so the URL can never be
    // interpreted as shell syntax. Passing the URL through a shell string would
    // let `$(...)`, backticks, or `$VAR` in the URL execute as commands.
    execFile('open', ['-a', appName, trimmed], (err) => {
      if (err) {
        shell.openExternal(trimmed).finally(() => resolve({ ok: true }));
      } else {
        resolve({ ok: true });
      }
    });
  });
});

ipc.handle('dialog-open-folder', async () => {
  // Since Electron 43 the OS no longer remembers where the picker was last
  // left (it opens in Downloads), so start next to the last folder opened.
  const lastDir = loadSettings().lastOpenFolderDir;
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory'],
    ...(typeof lastDir === 'string' && lastDir && fs.existsSync(lastDir) ? { defaultPath: lastDir } : {}),
  });
  if (result.canceled) return null;
  const chosen = result.filePaths[0];
  persistSettings({ lastOpenFolderDir: path.dirname(chosen) }).catch(() => {
    /* only a convenience */
  });
  return chosen;
});

// ── Workspace file watcher (external edits → renderer refresh) ───────────────
let workspaceFileWatcher = null;
let workspaceWatcherRoot = null;

function broadcastWorkspaceFileEvent(relPath) {
  const payload = { root: workspaceWatcherRoot, relPath };
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('marven-workspace-file-event', payload);
  }
}

ipc.handle('marven-workspace-watch', async (_event, rootPath) => {
  if (workspaceFileWatcher) {
    try { workspaceFileWatcher.close(); } catch {}
    workspaceFileWatcher = null;
    workspaceWatcherRoot = null;
  }
  if (!rootPath || typeof rootPath !== 'string') return { ok: true };
  let resolved;
  try {
    resolved = path.resolve(rootPath);
    if (!fs.existsSync(resolved)) return { ok: false, error: 'root-not-found' };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
  workspaceWatcherRoot = resolved;

  const tryWatch = (recursive) => {
    return fs.watch(resolved, recursive ? { recursive: true } : {}, (_ev, fname) => {
      if (!fname || typeof fname !== 'string') return;
      const rel = fname.split(path.sep).join('/');
      broadcastWorkspaceFileEvent(rel);
    });
  };

  try {
    // Prefer recursive watch (macOS / Windows). Linux often rejects recursive.
    workspaceFileWatcher = tryWatch(process.platform !== 'linux');
  } catch (err) {
    if (process.platform === 'linux') {
      try {
        workspaceFileWatcher = tryWatch(false);
      } catch (err2) {
        workspaceWatcherRoot = null;
        return { ok: false, error: String(err2 && err2.message || err2) };
      }
    } else {
      workspaceWatcherRoot = null;
      return { ok: false, error: String(err && err.message || err) };
    }
  }
  return { ok: true };
});

ipc.handle('marven-workspace-watch-stop', () => {
  if (workspaceFileWatcher) {
    try { workspaceFileWatcher.close(); } catch {}
    workspaceFileWatcher = null;
    workspaceWatcherRoot = null;
  }
  return { ok: true };
});

// ── Interactive terminal (node-pty) ───────────────────────────────────────────
// One PTY per `id`. The renderer derives a stable id from the workspace path
// so switching conversations within the same workspace reuses the PTY, and
// switching workspaces spawns a fresh shell. Lazy-require node-pty so a broken
// native binding only surfaces when the user actually opens the terminal.
let _pty = null;
function getPty() {
  if (_pty) return _pty;
  try {
    _pty = require('node-pty');
  } catch (err) {
    console.error('[Marven] node-pty failed to load:', err && err.message);
    _pty = null;
  }
  return _pty;
}

const ptys = new Map(); // id → { pty, buffer, lastActive }

// Keep at most this many background shells alive. Remounting the terminal UI
// (panel toggle, workspace switch) no longer kills the session, so without a
// cap, PTYs would accumulate across workspaces for the lifetime of the app.
const MAX_LIVE_PTYS = 6;
const PTY_BUFFER_LIMIT = 64 * 1024;

function evictOldestPty() {
  if (ptys.size <= MAX_LIVE_PTYS) return;
  let oldestId = null;
  let oldestTs = Infinity;
  for (const [id, entry] of ptys) {
    if (entry.lastActive < oldestTs) {
      oldestTs = entry.lastActive;
      oldestId = id;
    }
  }
  if (oldestId) {
    try { ptys.get(oldestId).pty.kill(); } catch {}
    ptys.delete(oldestId);
  }
}

ipc.handle('pty-start', (event, args) => {
  const { id, cwd, cols, rows } = args || {};
  if (!id) return { ok: false, error: 'missing-id' };
  const pty = getPty();
  if (!pty) return { ok: false, error: 'node-pty-unavailable' };

  // Reuse a live shell for the same id instead of killing it: remounting the
  // terminal UI (collapsing the panel, switching to Problems and back) must
  // not terminate running processes or reset the session.
  const existing = ptys.get(id);
  if (existing) {
    existing.lastActive = Date.now();
    // Output now goes to whoever reattached (a reloaded or reopened window),
    // not the window that first started the shell.
    existing.sender = event.sender;
    // Replay recent output so the fresh xterm instance has context.
    if (!event.sender.isDestroyed() && existing.buffer) {
      event.sender.send('pty-data', { id, data: existing.buffer });
    }
    return { ok: true, reused: true };
  }
  evictOldestPty();

  // Pick a shell that actually exists on disk. $SHELL can point at a binary
  // that's been uninstalled or moved (e.g. fish removed via brew, bash path
  // changed) — passing that to pty.spawn surfaces as the opaque "posix_spawnp
  // failed." Walk a fallback chain and use the first one that's present.
  const shellCandidates = process.platform === 'win32'
    ? ['powershell.exe', 'cmd.exe']
    : [process.env.SHELL, '/bin/zsh', '/bin/bash', '/bin/sh'].filter(Boolean);
  let shell = null;
  for (const candidate of shellCandidates) {
    try {
      if (process.platform === 'win32' || fs.existsSync(candidate)) { shell = candidate; break; }
    } catch { /* keep looking */ }
  }
  if (!shell) {
    return { ok: false, error: `no usable shell found (tried: ${shellCandidates.join(', ')})` };
  }

  // Resolve cwd defensively — fall back to HOME if the path doesn't exist
  // (e.g. workspace was deleted while Marven was closed).
  let resolvedCwd = cwd && typeof cwd === 'string' ? cwd : process.env.HOME;
  try {
    if (!fs.existsSync(resolvedCwd)) resolvedCwd = process.env.HOME;
  } catch {
    resolvedCwd = process.env.HOME;
  }

  // Launch as a login shell on Unix — what Terminal.app/iTerm2 do. Without
  // this, zsh launched from an Electron subprocess on macOS sometimes decides
  // it's non-interactive and exits cleanly (exitCode 0) the moment it starts,
  // which leaves the user with a "shell that won't echo." -l also makes the
  // shell source /etc/zprofile and ~/.zprofile so PATH and other login-time
  // env vars are set correctly inside the PTY.
  const shellArgs = process.platform === 'win32' ? [] : ['-l'];

  try {
    const p = pty.spawn(shell, shellArgs, {
      name: 'xterm-256color',
      cols: Math.max(20, Math.floor(cols || 80)),
      rows: Math.max(5, Math.floor(rows || 24)),
      cwd: resolvedCwd,
      env: terminalEnv(),
    });
    const entry = { pty: p, buffer: '', lastActive: Date.now(), sender: event.sender };
    ptys.set(id, entry);
    p.onData((data) => {
      entry.lastActive = Date.now();
      // Ring buffer so a remounted terminal can replay what it missed.
      entry.buffer += data;
      if (entry.buffer.length > PTY_BUFFER_LIMIT) {
        entry.buffer = entry.buffer.slice(-PTY_BUFFER_LIMIT);
      }
      // Renderer may have been destroyed (window close, navigation). Guard.
      if (entry.sender.isDestroyed()) return;
      entry.sender.send('pty-data', { id, data });
    });
    p.onExit(({ exitCode }) => {
      if (!entry.sender.isDestroyed()) {
        entry.sender.send('pty-exit', { id, exitCode });
      }
      // Identity check: kill() delivers SIGHUP asynchronously, so the
      // OLD pty's exit can fire after a replacement was registered under the
      // same id. Only remove the registry entry that belongs to this process,
      // otherwise the new shell becomes unreachable and leaks.
      if (ptys.get(id)?.pty === p) {
        ptys.delete(id);
      }
    });
    return { ok: true };
  } catch (err) {
    console.error('[Marven] pty.spawn failed:', err && err.message, 'shell=', shell, 'cwd=', resolvedCwd);
    return { ok: false, error: `${err && err.message || err} (shell: ${shell}, cwd: ${resolvedCwd || '<unset>'})` };
  }
});

ipc.on('pty-write', (_e, args) => {
  const { id, data } = args || {};
  const entry = ptys.get(id);
  if (!entry) {
    console.warn('[Marven] pty-write: no PTY for id', id, '(known ids:', [...ptys.keys()], ')');
    return;
  }
  entry.lastActive = Date.now();
  try { entry.pty.write(data); } catch (err) { console.error('[Marven] pty.write failed:', err && err.message); }
});

ipc.on('pty-resize', (_e, args) => {
  const { id, cols, rows } = args || {};
  const entry = ptys.get(id);
  if (!entry) return;
  try {
    entry.pty.resize(Math.max(20, Math.floor(cols || 80)), Math.max(5, Math.floor(rows || 24)));
  } catch {}
});

ipc.on('pty-kill', (_e, args) => {
  const { id } = args || {};
  const entry = ptys.get(id);
  if (!entry) return;
  try { entry.pty.kill(); } catch {}
  ptys.delete(id);
});

// Cleanup all PTYs on quit so we don't leak shells.
app.on('before-quit', (e) => {
  // Before anything is torn down, make sure no unsaved editor changes are
  // about to be thrown away. Cancelling leaves the app fully running.
  if (!unsavedCheckPassed && !skipUnsavedCheck && mainWindow && !mainWindow.isDestroyed()) {
    e.preventDefault();
    confirmDiscardUnsaved().then((ok) => {
      if (!ok) {
        isQuitting = false;
        return;
      }
      unsavedCheckPassed = true;
      app.quit();
    });
    return;
  }
  // Every real quit path (Cmd+Q, Dock > Quit, logout/shutdown, the updater's
  // quitAndInstall, app.quit() from a signal) comes through here. Mark the
  // quit first so the window 'close' handler stops hiding the window instead
  // of closing it — otherwise macOS vetoes the quit after we've already torn
  // down every shell and the file watcher below.
  isQuitting = true;
  inAppBrowser.flush();
  if (workspaceFileWatcher) {
    try { workspaceFileWatcher.close(); } catch {}
    workspaceFileWatcher = null;
    workspaceWatcherRoot = null;
  }
  for (const entry of ptys.values()) {
    try { entry.pty.kill(); } catch {}
  }
  ptys.clear();
  // Dev servers the agent started in the background (run_command). The kill
  // hook is registered by the in-process Next server (packaged builds only).
  try { if (typeof globalThis.__marvenKillAgentProcesses === 'function') globalThis.__marvenKillAgentProcesses(); } catch {}
  try { nativeStt.dispose(); } catch {}
  try { notch.dispose(); } catch {}
  // Language servers are separate processes; don't leave them running.
  try { lspManager.dispose(); } catch (err) {
    console.error('[Marven] LSP shutdown failed:', err && err.message);
  }
});

app.whenReady().then(async () => {
  Menu.setApplicationMenu(Menu.buildFromTemplate(appMenuTemplate({ isPackaged: app.isPackaged })));
  // The XWayland relaunch made it this far: it worked.
  if (relaunchedIntoXWayland) removeXWaylandMarker();
  // Decrypt the API keys (and encrypt any still in plaintext) before anything
  // reads settings.
  try {
    const rewrite = await secretStore.init(readStoredSettings(), SECRET_SETTING_KEYS);
    if (Object.keys(rewrite).length > 0) writeStoredSettings({ ...readStoredSettings(), ...rewrite });
  } catch (err) {
    console.error('[Marven] Could not load saved API keys:', err && err.message);
  }
  settingsFile.ensureCopy();
  applySettings(loadSettings());
  await startNextServer();
  // Only waits on the very first launch, when no PATH was remembered yet.
  await shellPath.ready;

  // One onBeforeSendHeaders listener for the default session (Electron keeps
  // only the last one registered): it stamps the API token on requests to the
  // app's own origin from the app window's top-level frame (subframes such as
  // the editor preview get it only for the read-only preview/file GETs; see
  // electron/apiToken.js), and fixes the Origin header for the Web Speech API.
  // Registered before the window loads so the renderer's first API calls
  // already carry the token. The in-app browser uses its own partition
  // (electron/browser/session.js), so its pages never get the token.
  const requestHeaders = createRequestHeaderHandler({
    port: APP_PORT,
    token: API_TOKEN,
    speechOrigin: `http://localhost:${APP_PORT}`,
    isAppWebContents: (id) =>
      (!!mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.id === id) ||
      (!!companion && companion.webContentsId() === id),
  });
  session.defaultSession.webRequest.onBeforeSendHeaders(requestHeaders.filter, requestHeaders.listener);

  // Set custom dock icon on macOS
  if (process.platform === 'darwin' && !APP_ICON.isEmpty()) {
    app.dock.setIcon(APP_ICON);
  }

  createWindow();
  createTray();
  companion = createCompanion({
    appPort: APP_PORT,
    savePosition: saveCompanionPosition,
    isQuitting: () => isQuitting,
    nativeWayland: linuxStartup.needsRestart,
    xwaylandFailed: linuxStartup.xwaylandFailed,
    onStatusChange: (s) => {
      rebuildTrayMenu();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('companion-visibility', { visible: s.visible, wakeWord: s.wakeWord });
      }
    },
  });
  // Register Marven's own Listen shortcut first so Mini Me's hotkey can't take it.
  const ok = globalShortcut.register('CommandOrControl+Shift+M', () => {
    triggerVoice();
  });

  if (!ok) {
    console.warn('[Marven] Global shortcut Cmd+Shift+M could not be registered.');
    console.warn('[Marven] Another app may already own this shortcut.');
  } else {
    console.log('[Marven] Global shortcut registered: Cmd+Shift+M');
  }

  companion.applySettings(loadSettings());

  if (!isDev) {
    // Keep automatic downloads enabled by design. electron-updater verifies
    // provider metadata and artifact signatures when the release is signed.
    // Releases are not code-signed yet (build.yml sets ALLOW_UNSIGNED_RELEASE),
    // so today only the SHA-512 in latest*.yml is checked.
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowDowngrade = false;

    // Fired just before the updater closes the windows to install; without
    // this the hide-on-close handler would veto the install's quit.
    autoUpdater.on('before-quit-for-update', () => {
      isQuitting = true;
      skipUnsavedCheck = true;
    });

    autoUpdater.on('update-available', (info) => {
      updateStatus.report({ type: 'available', version: info.version });
    });

    autoUpdater.on('download-progress', (progress) => {
      updateStatus.report({
        type: 'progress',
        percent: Math.round(progress.percent),
        transferred: progress.transferred,
        total: progress.total,
        bytesPerSecond: progress.bytesPerSecond,
      });
    });

    autoUpdater.on('update-downloaded', (info) => {
      updateReady = true;
      rebuildTrayMenu();
      updateStatus.report({ type: 'ready', version: info.version });
    });

    autoUpdater.on('update-not-available', () => {
      updateStatus.report({ type: 'up-to-date' });
    });

    autoUpdater.on('error', (err) => {
      console.error('[Marven] Auto-updater error:', err.message);
      updateStatus.report({ type: 'error', message: err.message });
    });

    checkForUpdatesSafely();
    // Marven often stays open for weeks in the menu bar; check again
    // periodically instead of only at launch.
    setInterval(checkForUpdatesSafely, UPDATE_CHECK_INTERVAL_MS);
  }

  // Content-Security-Policy for the renderer. The renderer only ever loads our
  // own local app, so we stamp a CSP on responses served by the app origin.
  // This locks down object/embed injection, base-tag hijacking, framing, and
  // form exfiltration, and sets a default-src baseline. connect-src stays open
  // because users configure arbitrary AI provider endpoints (Groq, OpenAI,
  // Anthropic, OpenRouter, NIM, Ollama, ElevenLabs, custom local servers).
  // NOTE: script-src still allows 'unsafe-inline' because Next.js App Router
  // ships inline bootstrap scripts without nonces; tightening this to a
  // nonce-based policy is a follow-up that requires launch-testing the build.
  const APP_ORIGIN = `http://localhost:${isDev ? 3000 : 47891}`;
  const scriptSrc = isDev
    ? "'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:" // HMR needs eval in dev
    : "'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:"; // wasm-unsafe-eval for local STT/embeddings
  const CSP = [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "media-src 'self' blob: data:",
    "worker-src 'self' blob:",
    "connect-src * data: blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join('; ');
  // Workspace previews keep their own sandbox policy and may be framed by the
  // app window; see electron/appCsp.js.
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: withAppCsp(details.url, details.responseHeaders, { appOrigin: APP_ORIGIN, csp: CSP }),
    });
  });

  // (The Web Speech API Origin fix lives in the single onBeforeSendHeaders
  // listener registered before createWindow(), with the API token.)
}).catch((err) => {
  console.error('[Marven] Startup failed:', err && err.message ? err.message : err);
  app.quit();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  projectServer.closeAll();
  inAppBrowser.flush();
});

// SIGTERM (kill, `concurrently` shutting down dev, launchd) and SIGINT
// (Ctrl+C in the dev terminal) should run the normal quit path so the
// before-quit cleanup happens and the hide-on-close handler doesn't veto it.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    isQuitting = true;
    skipUnsavedCheck = true;
    app.quit();
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (mainWindow) { mainWindow.show(); mainWindow.focus(); }
});

// Someone launched Marven again (Finder, Spotlight, `open -a`) while this
// instance is running: bring the existing window forward instead.
app.on('second-instance', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
});
