// The PATH of the user's login shell, for the programs Marven starts (agent
// commands, git, language servers). Marven used to stop and wait for the shell
// at every launch, 1-3 s with a typical zsh setup. Now the PATH found last time
// is used at once and the shell is asked again in the background, so a changed
// setup is picked up shortly after the launch that follows it.
//
// The local server runs in this process and everything it starts copies
// process.env at that moment, so updating process.env.PATH is enough.
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { stripVTControlCharacters } = require('util');
const { toolPath } = require('./toolPath');

// A shell setup that waits for something would otherwise hold up the first launch forever.
const FIRST_LAUNCH_WAIT_MS = 10_000;
const SHELL_TIMEOUT_MS = 30_000;
const MARK = '_MARVEN_SHELL_ENV_';
// `command` skips any alias named env; printing between marks skips whatever
// else the shell's start-up files print.
const PRINT_ENV = `echo -n "${MARK}"; command env; echo -n "${MARK}"; exit`;

function loginShell(env) {
  try {
    return os.userInfo().shell || env.SHELL || null;
  } catch {
    return env.SHELL || null;
  }
}

function pathFrom(shell, env, timeoutMs) {
  return new Promise((resolve) => {
    const options = {
      env: {
        ...env,
        // Oh My Zsh would otherwise offer to update itself or start tmux.
        DISABLE_AUTO_UPDATE: 'true',
        ZSH_TMUX_AUTOSTARTED: 'true',
        ZSH_TMUX_AUTOSTART: 'false',
      },
      timeout: timeoutMs,
      killSignal: 'SIGKILL',
      maxBuffer: 16 * 1024 * 1024,
    };
    const child = execFile(shell, ['-ilc', PRINT_ENV], options, (err, stdout) => {
      if (err) return resolve({ path: null, timedOut: !!err.killed });
      const printed = stripVTControlCharacters(stdout.split(MARK)[1] || '');
      const line = printed.split('\n').find((l) => l.startsWith('PATH='));
      resolve({ path: line ? line.slice('PATH='.length) : null, timedOut: false });
    });
    // Nobody will answer, so a start-up file that asks something gets "no
    // answer" at once instead of waiting.
    child.stdin?.on('error', () => {});
    child.stdin?.end();
  });
}

/**
 * The login shell's PATH, or null. Shells that aren't POSIX (Nushell) fail, so
 * zsh and bash follow, but not after one that only took too long: their PATH
 * would lack what the user's own setup adds, and replace a good remembered one.
 * @param {Record<string, string | undefined>} env
 * @returns {Promise<string | null>}
 */
async function askLoginShell(env, timeoutMs = SHELL_TIMEOUT_MS) {
  for (const shell of new Set([loginShell(env), '/bin/zsh', '/bin/bash'])) {
    if (!shell) continue;
    const answer = await pathFrom(shell, env, timeoutMs);
    if (answer.path || answer.timedOut) return answer.path;
  }
  return null;
}

function readCache(file) {
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')).path;
    return typeof saved === 'string' && saved.trim() ? saved : null;
  } catch {
    return null; // first launch, or unreadable: ask the shell and wait
  }
}

function writeCache(file, value) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ path: value }), { mode: 0o600 });
  } catch (err) {
    console.warn('[Marven] Could not remember the login shell PATH:', err && err.message);
  }
}

/**
 * Sets env.PATH from the last launch and starts asking the login shell.
 * `ready` resolves once env.PATH is good to use: right away when a PATH was
 * remembered, otherwise when the shell has answered (or took too long).
 * `updated` resolves when the shell is done, whichever way it went.
 * @param {{
 *   cacheFile: string,
 *   env?: Record<string, string | undefined>,
 *   platform?: string,
 *   askShell?: (env: Record<string, string | undefined>) => Promise<string | null>,
 *   waitMs?: number,
 * }} options
 * @returns {{ ready: Promise<void>, updated: Promise<void> }}
 */
function startShellPath({
  cacheFile,
  env = process.env,
  platform = process.platform,
  askShell = askLoginShell,
  waitMs = FIRST_LAUNCH_WAIT_MS,
}) {
  // Windows apps already start with the user's PATH.
  if (platform === 'win32') return { ready: Promise.resolve(), updated: Promise.resolve() };

  // The shell builds on the PATH it is given, so it gets the one Marven was
  // started with: given last time's, folders the user removed would never go.
  const startedWith = { ...env };
  const use = (value) => { env.PATH = toolPath({ PATH: value, HOME: env.HOME }, platform); };
  const saved = readCache(cacheFile);
  use(saved ?? env.PATH);

  const updated = (async () => {
    try {
      const found = await askShell(startedWith);
      if (typeof found !== 'string' || !found.trim()) return;
      use(found);
      if (found !== saved) writeCache(cacheFile, found);
    } catch (err) {
      console.warn('[Marven] Could not ask the login shell for its PATH:', err && err.message);
    }
  })();

  if (saved) return { ready: Promise.resolve(), updated };
  let timer;
  const tooLong = new Promise((resolve) => { timer = setTimeout(resolve, waitMs); });
  return { ready: Promise.race([updated, tooLong]).finally(() => clearTimeout(timer)), updated };
}

module.exports = { startShellPath, askLoginShell };
