// electron/secretStore.js
//
// API keys in settings.json, encrypted with Electron's safeStorage through its
// async API (the sync encryptString/decryptString are deprecated in Electron
// 45 and removed in 46).
//
// Settings are read synchronously all over the main process, so the keys are
// decrypted once at startup (init) and held in memory; read() then answers
// from that. New keys are encrypted with encrypt() when settings are saved.
//
// Stored forms:
//   enc:v1:<base64>  written by the old sync encryptString
//   enc:v2:<base64>  written by encryptStringAsync
//   anything else    plaintext (secure storage unavailable, or from before
//                    encryption existed); init() encrypts it when it can.
// Both encrypted forms are decrypted with decryptStringAsync.
//
// Kept free of Electron imports (safeStorage is passed in) so it can be tested.

const PREFIXES = ['enc:v1:', 'enc:v2:'];
const NEW_PREFIX = 'enc:v2:';

function isEncrypted(value) {
  return typeof value === 'string' && PREFIXES.some((p) => value.startsWith(p));
}

function createSecretStore(safeStorage, log = console) {
  // stored (encrypted) value -> plaintext
  const plain = new Map();
  let available = false;

  async function encrypt(value) {
    if (!value) return '';
    if (!available) return value;
    try {
      const buf = await safeStorage.encryptStringAsync(value);
      const stored = `${NEW_PREFIX}${Buffer.from(buf).toString('base64')}`;
      plain.set(stored, value);
      return stored;
    } catch (err) {
      log.warn('[Marven] Could not encrypt a secret setting; using protected file fallback:', err && err.message);
      return value;
    }
  }

  return {
    /** Whether keys are encrypted on disk (false: plaintext in the 0600 settings file). */
    isAvailable: () => available,

    /**
     * Decrypts every stored key. Returns the stored values that should be
     * rewritten: plaintext keys now encrypted, and keys the OS asked to
     * re-encrypt (a rotated or stronger key). Call once the app is ready.
     *
     * @param {Record<string, unknown>} stored  raw settings.json contents
     * @param {string[]} keys  which settings are secrets
     * @returns {Promise<Record<string, string>>}
     */
    async init(stored, keys) {
      try {
        available = !!safeStorage && (await safeStorage.isAsyncEncryptionAvailable());
      } catch {
        available = false;
      }
      const rewrite = {};
      for (const key of keys) {
        const raw = stored && stored[key];
        if (!raw || typeof raw !== 'string') continue;
        if (!isEncrypted(raw)) {
          if (available) {
            const enc = await encrypt(raw);
            if (enc !== raw) rewrite[key] = enc;
          }
          continue;
        }
        if (!available) continue; // can't read it here; keep it as it is
        try {
          const prefix = PREFIXES.find((p) => raw.startsWith(p));
          const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(
            Buffer.from(raw.slice(prefix.length), 'base64'),
          );
          plain.set(raw, result);
          if (shouldReEncrypt || prefix !== NEW_PREFIX) {
            const enc = await encrypt(result);
            if (enc !== result) rewrite[key] = enc;
          }
        } catch (err) {
          log.error('[Marven] Could not decrypt a stored secret setting:', err && err.message);
        }
      }
      return rewrite;
    },

    /** The plaintext for a stored value ('' when it can't be read). Synchronous. */
    read(raw) {
      if (!raw || typeof raw !== 'string') return '';
      if (!isEncrypted(raw)) return raw;
      return plain.get(raw) ?? '';
    },

    encrypt,
  };
}

module.exports = { createSecretStore, isEncrypted };
