// electron/lsp/lspManager.js
const { spawn } = require("child_process");
const { EventEmitter } = require("events");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { LSP_SERVERS } = require("./lspServers");
const { sanitizedEnv } = require("../envSanitize");

const DEFAULT_INSTALL_ROOT = path.join(os.homedir(), ".marven", "lsp");

// How long a language server stays alive after its last editor session
// closes. Switching files closes the old session and opens the new one right
// after, so killing immediately would tear down (and then reuse) a dying
// server on every file switch.
const DEFAULT_IDLE_SHUTDOWN_MS = 30_000;

/** One argument for cmd.exe: quoted when it has spaces or special characters. */
function quoteForCmd(arg) {
  const s = String(arg);
  if (/^[\w@./:\\=-]+$/.test(s)) return s;
  return `"${s.replace(/"/g, '""')}"`;
}

/**
 * How to start a language server installed under `installDir`. The
 * node_modules/.bin entry is a shell script elsewhere but a .cmd shim on
 * Windows, which can't be spawned without a shell; there, run the package's
 * own JS entry with node instead.
 */
function serverLaunch(installDir, command, args, platform = process.platform) {
  const bin = path.join(installDir, "node_modules", ".bin", command);
  if (platform !== "win32") return { file: bin, args };
  try {
    const pkgDir = path.join(installDir, "node_modules", command);
    const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, "package.json"), "utf8"));
    const entry = typeof pkg.bin === "string" ? pkg.bin : pkg.bin && pkg.bin[command];
    if (entry) return { file: "node", args: [path.join(pkgDir, entry), ...args] };
  } catch {
    /* fall through to the shim */
  }
  return { file: `${bin}.cmd`, args, shell: true };
}

function defaultRunNpmInstall(languageId, { installDir, npmPackages }) {
  return new Promise((resolve) => {
    // --ignore-scripts: the pinned packages need no install scripts, and a
    // compromised dependency can't run code at install time.
    const args = ["install", ...npmPackages, "--prefix", installDir, "--no-audit", "--no-fund", "--ignore-scripts"];
    // On Windows npm is npm.cmd, which Node only runs through a shell.
    const child = process.platform === "win32"
      ? spawn("npm", args.map(quoteForCmd), { stdio: ["ignore", "pipe", "pipe"], env: sanitizedEnv(), shell: true, windowsHide: true })
      : spawn("npm", args, { stdio: ["ignore", "pipe", "pipe"], env: sanitizedEnv() });
    let stderr = "";
    child.stderr.on("data", (b) => { stderr += b.toString("utf8"); });
    child.on("exit", (code) => resolve({ code: code ?? 1, stderr }));
    child.on("error", (err) => {
      // ENOENT here means `npm` itself isn't on PATH — surface a clear,
      // actionable message instead of the cryptic spawn error.
      const raw = String((err && err.message) || err);
      const friendly = /ENOENT/.test(raw)
        ? `npm not found on PATH. Marven uses npm to install language servers (typescript-language-server, etc.) into ~/.marven/lsp/. Install Node.js from https://nodejs.org and restart Marven. Original error: ${raw}`
        : raw;
      resolve({ code: 1, stderr: friendly });
    });
  });
}

class LspManager extends EventEmitter {
  constructor(opts = {}) {
    super();
    this.installRoot = opts.installRoot || DEFAULT_INSTALL_ROOT;
    this._isInstalledOverride = opts.isInstalled || null;
    this._runInstall = opts.runInstall || null; // injected for tests; set in Task 4.
    this._spawnFn = opts.spawnFn || spawn; // injectable for tests
    this._idleShutdownMs = typeof opts.idleShutdownMs === "number" ? opts.idleShutdownMs : DEFAULT_IDLE_SHUTDOWN_MS;
    this._disposed = false;
    this._servers = new Map();   // languageId -> { child, buf, pending, nextId, sessions, idleTimer, opening }
    this._sessions = new Map();  // sessionId -> { languageId, filePath, version }
    this._installing = new Map(); // languageId -> Promise<EnsureResult>
    this._ensuring = new Map();   // languageId -> Promise<EnsureResult> (spawn mutex)
  }

  _binPath(languageId) {
    const spec = LSP_SERVERS[languageId];
    return path.join(this.installRoot, languageId, "node_modules", ".bin", spec.command);
  }

  _isInstalled(languageId) {
    if (this._isInstalledOverride) return this._isInstalledOverride(languageId);
    try {
      const bin = this._binPath(languageId);
      return fs.existsSync(bin) || (process.platform === "win32" && fs.existsSync(`${bin}.cmd`));
    } catch {
      return false;
    }
  }

  async ensure(languageId) {
    const spec = LSP_SERVERS[languageId];
    if (!spec) return { status: "failed", error: `unknown languageId: ${languageId}` };
    if (this._disposed) return { status: "failed", error: "LSP manager is shut down" };
    if (this._servers.has(languageId)) return { status: "ready" };

    // Mutex: two concurrent opens for the same language must not both pass the
    // has() check above and spawn duplicate servers (the first child would
    // leak forever, its stdout frames dispatched into the wrong state).
    const inFlight = this._ensuring.get(languageId);
    if (inFlight) return inFlight;

    const p = (async () => {
      if (!this._isInstalled(languageId)) {
        const installRes = await this._install(languageId);
        if (installRes.status !== "ready") return installRes;
      }
      if (this._disposed) return { status: "failed", error: "LSP manager is shut down" };
      this._spawn(languageId);
      return { status: "ready" };
    })();

    this._ensuring.set(languageId, p);
    try {
      return await p;
    } finally {
      this._ensuring.delete(languageId);
    }
  }

  _spawn(languageId) {
    const spec = LSP_SERVERS[languageId];
    const launch = serverLaunch(path.join(this.installRoot, languageId), spec.command, spec.args);
    const child = this._spawnFn(launch.file, launch.args, {
      stdio: "pipe",
      env: sanitizedEnv(),
      ...(launch.shell ? { shell: true } : {}),
      ...(process.platform === "win32" ? { windowsHide: true } : {}),
    });
    const state = {
      languageId,
      child,
      buf: Buffer.alloc(0),
      pending: new Map(), // id -> { resolve, reject }
      nextId: 1,
      sessions: new Set(),
      initialized: false,
      initPromise: null,
      idleTimer: null, // pending shutdown after the last session closed
      opening: 0,      // openSession calls in flight against this server
    };
    this._servers.set(languageId, state);

    // Stream 'error' events (EPIPE after the server dies mid-write, etc.) have
    // no default handler — without listeners they crash the whole app.
    const swallow = () => {};
    child.on("error", (err) => this.emit("server-error", { languageId, error: err }));
    child.stdin?.on?.("error", swallow);
    child.stdout?.on?.("error", swallow);
    child.stderr?.on?.("error", swallow);

    // Handlers are bound to this server's own state (not looked up by
    // languageId): a dying server's late output or exit must never touch a
    // replacement already registered under the same languageId.
    child.stdout.on("data", (chunk) => this._onData(state, chunk));
    child.stderr.on("data", (chunk) => this.emit("stderr", { languageId, text: chunk.toString("utf8") }));
    child.on("exit", (code, signal) => this._onExit(state, code, signal));
  }

  _onData(state, chunk) {
    if (this._servers.get(state.languageId) !== state) return;
    state.buf = Buffer.concat([state.buf, chunk]);
    while (true) {
      const sep = state.buf.indexOf("\r\n\r\n");
      if (sep < 0) return;
      const header = state.buf.slice(0, sep).toString("utf8");
      const m = header.match(/Content-Length:\s*(\d+)/i);
      if (!m) {
        // Bad frame; drop a byte to attempt resync.
        state.buf = state.buf.slice(sep + 4);
        continue;
      }
      const len = parseInt(m[1], 10);
      const start = sep + 4;
      if (state.buf.length < start + len) return; // need more bytes
      const body = state.buf.slice(start, start + len).toString("utf8");
      state.buf = state.buf.slice(start + len);
      let msg;
      try { msg = JSON.parse(body); } catch { continue; }
      this._dispatch(state, msg);
    }
  }

  _dispatch(state, msg) {
    const { languageId } = state;
    if (msg.id !== undefined && (msg.result !== undefined || msg.error !== undefined)) {
      const p = state.pending.get(msg.id);
      if (!p) return;
      state.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message || "LSP error"));
      else p.resolve(msg.result);
      return;
    }
    if (msg.method) {
      this.emit("notification", { languageId, method: msg.method, params: msg.params });
    }
  }

  _onExit(state, code, signal) {
    const { languageId } = state;
    const wasCurrent = this._servers.get(languageId) === state;
    this._forgetServer(state, `LSP server for ${languageId} exited (code=${code})`);
    if (wasCurrent) this.emit("server-exit", { languageId, code, signal });
  }

  // Drop every trace of a server: cancel its idle shutdown, fail its pending
  // requests, remove its sessions (they referred to documents opened on this
  // process, which a respawned server knows nothing about) and unregister it
  // so the next ensure()/openSession() spawns a fresh one.
  _forgetServer(state, reason) {
    if (state.idleTimer) {
      clearTimeout(state.idleTimer);
      state.idleTimer = null;
    }
    for (const { reject } of state.pending.values()) {
      reject(new Error(reason));
    }
    state.pending.clear();
    for (const sessionId of state.sessions) this._sessions.delete(sessionId);
    state.sessions.clear();
    if (this._servers.get(state.languageId) === state) this._servers.delete(state.languageId);
  }

  _cancelIdleShutdown(state) {
    if (state.idleTimer) {
      clearTimeout(state.idleTimer);
      state.idleTimer = null;
    }
  }

  _scheduleIdleShutdown(state) {
    this._cancelIdleShutdown(state);
    if (state.sessions.size > 0 || state.opening > 0) return;
    state.idleTimer = setTimeout(() => {
      state.idleTimer = null;
      if (this._servers.get(state.languageId) !== state) return;
      if (state.sessions.size > 0 || state.opening > 0) return;
      try { state.child.kill(); } catch {}
    }, this._idleShutdownMs);
    // Never keep the process alive just to run this timer.
    state.idleTimer.unref?.();
  }

  _writeFrame(languageId, obj) {
    const state = this._servers.get(languageId);
    if (!state) throw new Error(`no server for ${languageId}`);
    const body = Buffer.from(JSON.stringify(obj), "utf8");
    const header = Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, "utf8");
    try {
      state.child.stdin.write(Buffer.concat([header, body]));
    } catch (err) {
      // Server died between the lookup and this write — tear it down so the
      // next ensure() respawns instead of every request failing with EPIPE.
      try { state.child.kill(); } catch {}
      throw new Error(`LSP write failed: ${(err && err.message) || err}`);
    }
  }

  _sendRequest(languageId, method, params) {
    const state = this._servers.get(languageId);
    if (!state) return Promise.reject(new Error(`no server for ${languageId}`));
    const id = state.nextId++;
    const p = new Promise((resolve, reject) => state.pending.set(id, { resolve, reject }));
    this._writeFrame(languageId, { jsonrpc: "2.0", id, method, params });
    return p;
  }

  _sendNotification(languageId, method, params) {
    this._writeFrame(languageId, { jsonrpc: "2.0", method, params });
  }

  _filePathToUri(filePath) {
    // Convert absolute path to file:// URI with percent-encoding.
    const norm = filePath.replace(/\\/g, "/");
    const withSlash = norm.startsWith("/") ? norm : "/" + norm;
    return "file://" + withSlash.split("/").map(encodeURIComponent).join("/").replace(/%2F/g, "/");
  }

  _languageIdToLspId(languageId) {
    // LSP "languageId" for didOpen — for our TS server we send "typescript".
    return languageId;
  }

  async openSession({ languageId, filePath, workspaceRoot, text = "" }) {
    // Fast path: server already running — send initialize synchronously (no awaits) so
    // tests and callers can observe the framed bytes before awaiting the returned promise.
    if (!this._servers.has(languageId)) {
      const r = await this.ensure(languageId);
      if (r.status !== "ready") throw new Error(`LSP not ready: ${r.error || r.status}`);
    }
    const state = this._servers.get(languageId);
    if (!state) throw new Error(`LSP server for ${languageId} is not running`);

    // A session is coming: keep the server alive even if it was idling
    // toward shutdown (close-then-open when the user switches files).
    this._cancelIdleShutdown(state);
    state.opening++;
    try {
      return await this._openSessionOn(state, { languageId, filePath, workspaceRoot, text });
    } finally {
      state.opening--;
      if (this._servers.get(languageId) === state) this._scheduleIdleShutdown(state);
    }
  }

  async _openSessionOn(state, { languageId, filePath, workspaceRoot, text }) {
    let initPromise = state.initPromise ?? null;
    if (!state.initialized && !initPromise) {
      const rootUri = this._filePathToUri(workspaceRoot);
      // Shared across concurrent openSession calls so a second file opened
      // while initialize is still in flight awaits the same handshake instead
      // of sending didOpen before the server finished initializing (spec
      // violation that makes some servers drop or error on early messages).
      initPromise = this._sendRequest(languageId, "initialize", {
        processId: process.pid,
        rootUri,
        capabilities: {
          textDocument: {
            synchronization: { dynamicRegistration: false, didSave: true },
            hover: { contentFormat: ["markdown", "plaintext"] },
            completion: { completionItem: { snippetSupport: false } },
            definition: {},
            rename: {},
            publishDiagnostics: { relatedInformation: true },
          },
          workspace: { workspaceEdit: { documentChanges: true } },
        },
        initializationOptions: LSP_SERVERS[languageId].initializationOptions || {},
        workspaceFolders: [{ uri: rootUri, name: path.basename(workspaceRoot) }],
      });
      state.initPromise = initPromise;
    }
    if (initPromise) {
      await initPromise;
      if (this._servers.get(languageId) !== state) {
        throw new Error(`LSP server for ${languageId} exited during startup`);
      }
      if (!state.initialized) {
        this._sendNotification(languageId, "initialized", {});
        state.initialized = true;
        state.initPromise = null;
      }
    }

    const sessionId = `s_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const session = { sessionId, languageId, filePath, version: 1, text };
    this._sessions.set(sessionId, session);
    state.sessions.add(sessionId);

    this._sendNotification(languageId, "textDocument/didOpen", {
      textDocument: {
        uri: this._filePathToUri(filePath),
        languageId: this._languageIdToLspId(languageId),
        version: 1,
        text,
      },
    });

    return { sessionId };
  }

  didChange(sessionId, { version, text }) {
    const s = this._sessions.get(sessionId);
    if (!s) return;
    s.version = version;
    s.text = text;
    this._sendNotification(s.languageId, "textDocument/didChange", {
      textDocument: { uri: this._filePathToUri(s.filePath), version },
      contentChanges: [{ text }],
    });
  }

  async closeSession(sessionId) {
    const s = this._sessions.get(sessionId);
    if (!s) return;
    this._sessions.delete(sessionId);
    try {
      this._sendNotification(s.languageId, "textDocument/didClose", {
        textDocument: { uri: this._filePathToUri(s.filePath) },
      });
    } catch {
      // Server already gone — nothing to tell it.
    }
    const state = this._servers.get(s.languageId);
    if (state) {
      state.sessions.delete(sessionId);
      // Don't kill right away: the editor closes the old file's session just
      // before opening the next one. Shut down only if nothing reopens
      // within the grace period.
      if (state.sessions.size === 0) this._scheduleIdleShutdown(state);
    }
  }

  async request(sessionId, method, params) {
    const s = this._sessions.get(sessionId);
    if (!s) throw new Error(`unknown sessionId ${sessionId}`);
    const merged = {
      ...params,
      textDocument: { uri: this._filePathToUri(s.filePath), ...(params && params.textDocument) },
    };
    return this._sendRequest(s.languageId, method, merged);
  }

  async restart(languageId) {
    const state = this._servers.get(languageId);
    if (state) {
      // Wait for the exit to actually land before re-ensuring — otherwise
      // ensure() sees the stale entry and reports "ready" for a dead server.
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 2000);
        state.child.once("exit", () => { clearTimeout(timer); resolve(); });
        try { state.child.kill(); } catch { clearTimeout(timer); resolve(); }
      });
      // If the exit never arrived, don't let ensure() report the stale entry
      // as "ready".
      this._forgetServer(state, `LSP server for ${languageId} restarted`);
    }
    return this.ensure(languageId);
  }

  // Kill every language server and forget all sessions. Called when the app
  // quits so no server process outlives Marven. The manager refuses to spawn
  // new servers afterwards.
  dispose() {
    this._disposed = true;
    for (const state of Array.from(this._servers.values())) {
      const { child } = state;
      this._forgetServer(state, `LSP server for ${state.languageId} shut down`);
      try { child.kill(); } catch {}
    }
    this._sessions.clear();
  }

  listSessions() {
    return Array.from(this._sessions.values()).map((s) => ({ ...s }));
  }

  async _install(languageId) {
    if (this._installing.has(languageId)) return this._installing.get(languageId);
    const spec = LSP_SERVERS[languageId];
    if (!spec) return { status: "failed", error: `unknown languageId: ${languageId}` };

    const p = (async () => {
      this.emit("install-status", { languageId, state: "installing" });
      const installDir = path.join(this.installRoot, languageId);
      try { fs.mkdirSync(installDir, { recursive: true }); } catch {}
      const runner = this._runInstall || defaultRunNpmInstall;
      const { code, stderr } = await runner(languageId, { installDir, npmPackages: spec.npmPackages });
      if (code === 0 && this._isInstalled(languageId)) {
        this.emit("install-status", { languageId, state: "installed" });
        return { status: "ready" };
      }
      this.emit("install-status", { languageId, state: "install-failed", error: stderr });
      return { status: "failed", error: stderr || `npm install exited with code ${code}` };
    })();

    this._installing.set(languageId, p);
    try {
      return await p;
    } finally {
      this._installing.delete(languageId);
    }
  }
}

module.exports = {
  serverLaunch,
  quoteForCmd,
  LspManager,
};
