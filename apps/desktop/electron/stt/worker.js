// Utility-process entry for native speech-to-text (transcribe.cpp).
//
// The native library runs here, not in Electron's main process, so a crash in
// native code (for example an outdated Visual C++ runtime on Windows) ends
// this process only; host.js notices and Marven falls back to in-browser STT.
//
// Messages in:  { id, type: 'transcribe', modelPath, pcm: Float32Array, vocabulary?: string[], language?: 'en'|'ar'|'auto' }
//               { id, type: 'warm', modelPath }   load the model and run a short silent clip
//               { id, type: 'unload' }
// Messages out: { id, ok: true, text, ms } | { id, ok: false, error }

let tcPromise = null;
let loaded = null; // { path, model }
let queue = Promise.resolve();

function engine() {
  // transcribe-cpp is ESM-only; this file is CommonJS like the rest of electron/.
  if (!tcPromise) tcPromise = import('transcribe-cpp');
  return tcPromise;
}

async function getModel(modelPath) {
  if (loaded && loaded.path === modelPath) return loaded.model;
  if (loaded) {
    try { loaded.model.dispose(); } catch {}
    loaded = null;
  }
  const { TranscribeModel } = await engine();
  const model = await TranscribeModel.load(modelPath);
  loaded = { path: modelPath, model };
  return model;
}

async function transcribe({ modelPath, pcm, vocabulary, language }) {
  if (!(pcm instanceof Float32Array) || pcm.length === 0) return { text: '', ms: 0 };
  const model = await getModel(modelPath);
  const opts = {};
  if (Array.isArray(vocabulary) && vocabulary.length > 0 && model.supports('vocabulary')) {
    opts.vocabulary = vocabulary.filter((v) => typeof v === 'string' && v.trim()).slice(0, 32);
  }
  // A language hint for models that know it (Whisper); "auto" lets the
  // model detect it. Models that can't take a hint ignore it.
  const langs = (model.capabilities && model.capabilities.languages) || [];
  if (language && language !== 'auto' && langs.includes(language)) opts.language = language;
  const started = Date.now();
  const result = await model.transcribe(pcm, opts);
  return { text: (result.text || '').trim(), ms: Date.now() - started };
}

function handle(msg) {
  if (msg.type === 'transcribe') return transcribe(msg);
  if (msg.type === 'warm') {
    // Loading plus one tiny run pays the one-time costs (library init, model
    // load, GPU kernel compilation) before the user's first real utterance.
    return transcribe({ modelPath: msg.modelPath, pcm: new Float32Array(16000) }).then(() => ({}));
  }
  if (msg.type === 'unload') {
    if (loaded) {
      try { loaded.model.dispose(); } catch {}
      loaded = null;
    }
    return Promise.resolve({});
  }
  return Promise.reject(new Error(`Unknown request: ${msg.type}`));
}

process.parentPort.on('message', (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;
  // One request at a time: the model and its session are not shared across calls.
  queue = queue
    .then(() => handle(msg))
    .then(
      (result) => process.parentPort.postMessage({ id: msg.id, ok: true, ...result }),
      (err) => process.parentPort.postMessage({ id: msg.id, ok: false, error: err && err.message ? err.message : String(err) }),
    );
});
