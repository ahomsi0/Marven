// Native speech-to-text models (transcribe.cpp, the engine behind Handy).
//
// Each entry is a GGUF file that handy-computer publishes on Hugging Face,
// pinned to a repo revision and checked against its SHA-256 after download,
// so a model on disk is always exactly the file listed here.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');

const NATIVE_STT_MODELS = {
  'parakeet-v3': {
    repo: 'handy-computer/parakeet-tdt-0.6b-v3-gguf',
    revision: 'd8d8c32cb2017c57e5307767343e97870f8a7f53',
    file: 'parakeet-tdt-0.6b-v3-Q8_0.gguf',
    bytes: 739508576,
    sha256: '5859f77944efcd8eafa23a6350731960b2b55b2203df51f319665c807d802cc7',
  },
  'whisper-turbo': {
    repo: 'handy-computer/whisper-large-v3-turbo-gguf',
    revision: '18ada752005f5fddef499256f9a458d0b37a203a',
    file: 'whisper-large-v3-turbo-Q5_K_M.gguf',
    bytes: 619628096,
    sha256: '06fc9923c09fb3ae878ea12c34d1be3ed18fad039ab14b4b045c7b6c40af56b2',
  },
  'whisper-small-en': {
    repo: 'handy-computer/whisper-small.en-gguf',
    revision: 'ab86448a84fcc15a96a9a2216d93a8dac8427da3',
    file: 'whisper-small.en-Q8_0.gguf',
    bytes: 269674144,
    sha256: '9614e6b7fda2d26018e4f268aece8ca25a83296ea0b534169a585b740bfd71ef',
  },
  'parakeet-110m': {
    repo: 'handy-computer/parakeet-tdt_ctc-110m-gguf',
    revision: '1c3f0d5378fdd358905cc410a93ed9e64f52d170',
    file: 'parakeet-tdt_ctc-110m-Q8_0.gguf',
    bytes: 135373280,
    sha256: '7dd44c74a331d788a4e5f8b16913b3feb29ced22cf5613aad0e0f6cd30516296',
  },
};

// The prebuilt native package transcribe-cpp ships for each platform we build.
const NATIVE_PACKAGES = {
  'darwin-arm64': '@transcribe-cpp/darwin-arm64-metal',
  'darwin-x64': '@transcribe-cpp/darwin-x64-cpu',
  'linux-x64': '@transcribe-cpp/linux-x64-cpu-vulkan',
  'linux-arm64': '@transcribe-cpp/linux-arm64-cpu-vulkan',
  'win32-x64': '@transcribe-cpp/win32-x64-cpu-vulkan',
};

function isNativeModelId(id) {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(NATIVE_STT_MODELS, id);
}

function modelUrl(model) {
  return `https://huggingface.co/${model.repo}/resolve/${model.revision}/${model.file}`;
}

function modelPath(dir, id) {
  return path.join(dir, NATIVE_STT_MODELS[id].file);
}

/** A model counts as installed once its verified file is in place (size check only; the hash was checked on download). */
function isInstalled(dir, id) {
  try {
    return fs.statSync(modelPath(dir, id)).size === NATIVE_STT_MODELS[id].bytes;
  } catch {
    return false;
  }
}

/** Whether this platform has a native transcribe-cpp build installed. */
function nativePackageAvailable(platform = process.platform, arch = process.arch, resolve = require.resolve) {
  const pkg = NATIVE_PACKAGES[`${platform}-${arch}`];
  if (!pkg) return false;
  try {
    resolve(`${pkg}/package.json`);
    return true;
  } catch {
    return false;
  }
}

/**
 * Download a model into `dir`, verifying size and SHA-256 before it replaces
 * anything. Writes to `<file>.part` and renames on success, so a cancelled or
 * failed download never leaves a file that looks installed.
 */
async function downloadModel(id, dir, { fetchImpl = fetch, signal, onProgress, catalog = NATIVE_STT_MODELS } = {}) {
  if (typeof id !== 'string' || !Object.prototype.hasOwnProperty.call(catalog, id)) throw new Error(`Unknown model: ${id}`);
  const model = catalog[id];
  fs.mkdirSync(dir, { recursive: true });
  const finalPath = path.join(dir, model.file);
  const partPath = `${finalPath}.part`;

  const res = await fetchImpl(modelUrl(model), { signal, redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`Download failed (HTTP ${res.status})`);

  const hash = crypto.createHash('sha256');
  let loaded = 0;
  let lastReport = 0;
  const meter = new Transform({
    transform(chunk, _enc, cb) {
      loaded += chunk.length;
      if (loaded > model.bytes) return cb(new Error('Download is larger than expected'));
      hash.update(chunk);
      const now = Date.now();
      if (onProgress && now - lastReport >= 200) {
        lastReport = now;
        onProgress({ loaded, total: model.bytes });
      }
      cb(null, chunk);
    },
  });
  const out = fs.createWriteStream(partPath);
  try {
    // pipeline destroys every stream on failure (an abort, a size or network error).
    await pipeline(Readable.fromWeb(res.body), meter, out);
    if (loaded !== model.bytes) throw new Error('Download ended early');
    if (hash.digest('hex') !== model.sha256) throw new Error('Downloaded file failed its checksum');
    fs.renameSync(partPath, finalPath);
    onProgress?.({ loaded, total: model.bytes });
    return finalPath;
  } catch (err) {
    // Wait for the file to be closed (its open may still be in flight) before
    // removing it, or the open lands afterwards and leaves a stray .part file.
    if (!out.closed) await new Promise((resolve) => { out.once('close', resolve); out.destroy(); });
    try { fs.unlinkSync(partPath); } catch {}
    throw err;
  }
}

function removeModel(dir, id) {
  if (!isNativeModelId(id)) return;
  for (const p of [modelPath(dir, id), `${modelPath(dir, id)}.part`]) {
    try { fs.unlinkSync(p); } catch {}
  }
}

module.exports = {
  NATIVE_STT_MODELS,
  NATIVE_PACKAGES,
  isNativeModelId,
  modelUrl,
  modelPath,
  isInstalled,
  nativePackageAvailable,
  downloadModel,
  removeModel,
};
