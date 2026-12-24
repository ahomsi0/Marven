// electron/settingsFile.js
//
// settings.json holds every preference and the (encrypted) API keys. Reading a
// damaged file as "no settings" would let the next save write that over the
// keys, so:
//   - every write replaces the file in one step, so it can't be left half-written;
//   - a second copy with the same contents is kept in settings.json.bak;
//   - a damaged file is set aside as settings.damaged.json and the copy put back;
//   - a file that can't be read right now (permissions, a disk error) is never
//     written over.
//
// The copy always matches the latest save, so a key the user removes isn't
// left behind in it. Kept free of Electron imports so it can be tested.

const nodeFs = require('fs');
const path = require('path');

const isSettings = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

function createSettingsFile(getPath, { fs = nodeFs, log = console } = {}) {
  // What the user should be told, until problem() is taken:
  // 'restored' (from the copy) | 'reset' (no usable copy) | 'unreadable' | 'write-failed'
  let problem = null;
  let unreadable = false;

  /** @returns {{ state: 'ok'|'missing'|'damaged'|'unreadable', value?: object }} */
  function load(file) {
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch (err) {
      if (err && err.code === 'ENOENT') return { state: 'missing' };
      log.warn('[Marven] Could not read settings:', err && err.message);
      return { state: 'unreadable' };
    }
    try {
      const value = JSON.parse(text);
      if (isSettings(value)) return { state: 'ok', value };
    } catch { /* damaged */ }
    return { state: 'damaged' };
  }

  function replace(file, text) {
    const tmp = `${file}.tmp`;
    try {
      const fd = fs.openSync(tmp, 'w', 0o600);
      try {
        fs.writeFileSync(fd, text);
        fs.fsyncSync(fd); // on disk before the rename, or a power cut could leave it empty
      } finally {
        fs.closeSync(fd);
      }
      try { fs.chmodSync(tmp, 0o600); } catch { /* not supported here */ }
      fs.renameSync(tmp, file);
    } catch (err) {
      try { fs.unlinkSync(tmp); } catch { /* never created */ }
      throw err;
    }
  }

  function save(file, settings) {
    const text = JSON.stringify(settings, null, 2);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    replace(file, text);
    try {
      replace(`${file}.bak`, text);
    } catch (err) {
      log.warn('[Marven] Could not update the settings copy:', err && err.message);
    }
  }

  /** The stored settings, {} when there are none. Repairs a damaged file from its copy. */
  function read() {
    const file = getPath();
    const main = load(file);
    unreadable = main.state === 'unreadable';
    if (main.state === 'ok') return main.value;

    const copy = load(`${file}.bak`);
    if (main.state === 'unreadable') {
      problem = 'unreadable';
      return copy.value ?? {};
    }
    // No file and no copy: a first start.
    if (main.state === 'missing' && copy.state === 'missing') return {};

    if (main.state === 'damaged') {
      log.error('[Marven] settings.json is damaged; keeping it as settings.damaged.json.');
      try {
        fs.renameSync(file, path.join(path.dirname(file), 'settings.damaged.json'));
      } catch (err) {
        log.error('[Marven] Could not set the damaged settings aside:', err && err.message);
        unreadable = true; // so that no save destroys what may still be saved from it
      }
    }
    if (copy.state !== 'ok') {
      problem = 'reset';
      return {};
    }
    problem = 'restored';
    if (!unreadable) {
      try { save(file, copy.value); } catch (err) {
        log.error('[Marven] Could not put the settings copy back:', err && err.message);
      }
    }
    return copy.value;
  }

  /** Replaces the stored settings. Throws, leaving the file as it was, when that isn't possible. */
  function write(settings) {
    try {
      if (unreadable) read(); // it may be readable again
      if (unreadable) throw new Error('settings.json could not be read, so it was not replaced');
      save(getPath(), settings);
    } catch (err) {
      problem = 'write-failed';
      log.error('[Marven] Could not write settings:', err && err.message);
      throw err;
    }
  }

  return {
    read,
    write,
    /** Makes the copy for settings saved by a version that didn't keep one. */
    ensureCopy() {
      const file = getPath();
      const main = load(file);
      if (main.state !== 'ok' || load(`${file}.bak`).state === 'ok') return;
      try { replace(`${file}.bak`, JSON.stringify(main.value, null, 2)); } catch { /* next save makes it */ }
    },
    /** What went wrong since the last call, or null. */
    takeProblem() {
      const taken = problem;
      problem = null;
      return taken;
    },
  };
}

module.exports = { createSettingsFile };
