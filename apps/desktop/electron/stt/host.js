// Main-process side of native speech-to-text: model downloads, the utility
// process that runs transcribe.cpp (worker.js), and the IPC the renderer uses.

const path = require('path');
const {
  NATIVE_STT_MODELS,
  isNativeModelId,
  isInstalled,
  modelPath,
  nativePackageAvailable,
  downloadModel,
  removeModel,
} = require('./models');

const MAX_AUDIO_SAMPLES = 16000 * 120; // two minutes at 16 kHz
const REQUEST_TIMEOUT_MS = 120000;     // generous: the first call also loads the model
const MAX_CRASHES = 2;                 // consecutive worker crashes before we stop trying

function createNativeStt({ modelsDir, utilityProcess, isAllowedSender, platform = process.platform }) {
  let worker = null;
  let seq = 0;
  const pending = new Map(); // id → { resolve, reject, timer }
  let crashes = 0;
  let disabledReason = null;
  let download = null; // { id, loaded, total, controller }

  function failAll(message) {
    for (const [id, p] of pending) {
      clearTimeout(p.timer);
      p.reject(new Error(message));
      pending.delete(id);
    }
  }

  function ensureWorker() {
    if (worker) return worker;
    const child = utilityProcess.fork(path.join(__dirname, 'worker.js'), [], { serviceName: 'Marven Speech' });
    child.on('message', (msg) => {
      const p = msg && pending.get(msg.id);
      if (!p) return;
      clearTimeout(p.timer);
      pending.delete(msg.id);
      if (msg.ok) {
        crashes = 0;
        p.resolve(msg);
      } else {
        p.reject(new Error(msg.error || 'Transcription failed'));
      }
    });
    child.on('exit', (code) => {
      if (worker !== child) return;
      worker = null;
      if (pending.size === 0 && code === 0) return;
      crashes += 1;
      console.error(`[stt] speech engine exited (code ${code}); crash ${crashes}/${MAX_CRASHES}`);
      if (crashes >= MAX_CRASHES) {
        disabledReason = platform === 'win32'
          ? 'The speech engine keeps crashing. Installing the latest Microsoft Visual C++ Redistributable (x64) usually fixes this.'
          : 'The speech engine keeps crashing, so Marven switched back to in-browser transcription.';
      }
      failAll('The speech engine stopped unexpectedly');
    });
    worker = child;
    return child;
  }

  function request(payload) {
    if (disabledReason) return Promise.reject(new Error(disabledReason));
    const child = ensureWorker();
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('Transcription timed out'));
        // A stuck native call can't be interrupted; start fresh next time.
        if (worker === child) {
          worker = null;
          try { child.kill(); } catch {}
          failAll('The speech engine was restarted');
        }
      }, REQUEST_TIMEOUT_MS);
      pending.set(id, { resolve, reject, timer });
      child.postMessage({ id, ...payload });
    });
  }

  function status() {
    const supported = nativePackageAvailable();
    const models = {};
    for (const id of Object.keys(NATIVE_STT_MODELS)) {
      models[id] = { installed: isInstalled(modelsDir, id), bytes: NATIVE_STT_MODELS[id].bytes };
    }
    return {
      supported: supported && !disabledReason,
      reason: !supported ? 'No native speech engine for this platform' : disabledReason,
      models,
      download: download ? { id: download.id, loaded: download.loaded, total: download.total } : null,
    };
  }

  async function transcribe(modelId, pcm, vocabulary, language) {
    if (!isNativeModelId(modelId)) throw new Error('Unknown model');
    if (!(pcm instanceof Float32Array)) throw new Error('Audio must be 16 kHz mono Float32Array');
    if (pcm.length > MAX_AUDIO_SAMPLES) throw new Error('Audio is too long');
    if (!isInstalled(modelsDir, modelId)) throw new Error('Model is not downloaded');
    const vocab = Array.isArray(vocabulary)
      ? vocabulary.filter((v) => typeof v === 'string').map((v) => v.slice(0, 64)).slice(0, 32)
      : undefined;
    const lang = language === 'ar' || language === 'en' || language === 'auto' ? language : 'en';
    const res = await request({ type: 'transcribe', modelPath: modelPath(modelsDir, modelId), pcm, vocabulary: vocab, language: lang });
    return { text: res.text || '', ms: res.ms || 0 };
  }

  /** Load a downloaded model ahead of time; resolves false when there's nothing to warm. */
  async function warm(modelId) {
    if (disabledReason || !isNativeModelId(modelId) || !isInstalled(modelsDir, modelId)) return false;
    await request({ type: 'warm', modelPath: modelPath(modelsDir, modelId) });
    return true;
  }

  async function startDownload(modelId, sender) {
    if (!isNativeModelId(modelId)) throw new Error('Unknown model');
    if (download) throw new Error('Another model is already downloading');
    const controller = new AbortController();
    download = { id: modelId, loaded: 0, total: NATIVE_STT_MODELS[modelId].bytes, controller };
    const send = (data) => {
      if (sender && !sender.isDestroyed()) sender.send('stt-native:progress', { id: modelId, ...data });
    };
    try {
      await downloadModel(modelId, modelsDir, {
        signal: controller.signal,
        onProgress: ({ loaded, total }) => {
          download.loaded = loaded;
          send({ state: 'downloading', loaded, total });
        },
      });
      send({ state: 'done', loaded: download.total, total: download.total });
      return { ok: true };
    } catch (err) {
      const cancelled = controller.signal.aborted;
      send({ state: cancelled ? 'cancelled' : 'error', error: cancelled ? undefined : err.message });
      return { ok: false, cancelled, error: cancelled ? undefined : err.message };
    } finally {
      download = null;
    }
  }

  function cancelDownload() {
    if (download) download.controller.abort();
  }

  async function remove(modelId) {
    if (!isNativeModelId(modelId)) return;
    if (download && download.id === modelId) cancelDownload();
    // Release the memory-mapped file before deleting it.
    if (worker) await request({ type: 'unload' }).catch(() => {});
    removeModel(modelsDir, modelId);
  }

  function registerIpc(ipcMain) {
    const guard = (fn) => (event, ...args) => {
      if (!isAllowedSender(event)) throw new Error('Not allowed');
      return fn(event, ...args);
    };
    ipcMain.handle('stt-native:status', guard(() => status()));
    ipcMain.handle('stt-native:transcribe', guard((_e, modelId, pcm, vocabulary, language) => transcribe(modelId, pcm, vocabulary, language)));
    ipcMain.handle('stt-native:warm', guard((_e, modelId) => warm(modelId).catch(() => false)));
    ipcMain.handle('stt-native:download', guard((event, modelId) => startDownload(modelId, event.sender)));
    ipcMain.handle('stt-native:cancel-download', guard(() => cancelDownload()));
    ipcMain.handle('stt-native:remove', guard((_e, modelId) => remove(modelId)));
  }

  function dispose() {
    cancelDownload();
    failAll('Marven is quitting');
    if (worker) {
      const child = worker;
      worker = null;
      try { child.kill(); } catch {}
    }
  }

  return { status, transcribe, warm, startDownload, cancelDownload, remove, registerIpc, dispose };
}

module.exports = { createNativeStt };
