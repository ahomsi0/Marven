// electron/vad/sileroVad.js
//
// Neural voice-activity detection for the wake word: Silero VAD (MIT, model
// bundled next to this file) on onnxruntime-node. The wake listener used to
// decide "speech" by loudness, so in a noisy room (TV, music, a fan) every
// sound counted and was sent to speech-to-text. Silero tells speech from
// other sound, so only real speech is transcribed: less CPU and battery, and
// far fewer false wakes.
//
// The renderer streams 512-sample frames of 16 kHz mono audio (32 ms each);
// each frame returns the probability that it holds speech. The model keeps a
// recurrent state per stream, so every listener gets its own.

const path = require('path');

const FRAME_SAMPLES = 512;
const SAMPLE_RATE = 16000;
// Silero v5 reads each frame together with the last 64 samples of the one
// before it (its official wrapper does the same). Without them it scores
// everything as silence.
const CONTEXT_SAMPLES = 64;
const MODEL_PATH = path.join(__dirname, 'silero_vad.onnx');

function createSileroVad({ loadOrt = () => require('onnxruntime-node'), modelPath = MODEL_PATH, log = console } = {}) {
  let ort = null;
  let sessionPromise = null;
  let failed = null;
  // stream id -> { state: ort.Tensor, context: Float32Array, queue: Promise }
  const streams = new Map();

  function session() {
    if (failed) return Promise.reject(failed);
    if (!sessionPromise) {
      sessionPromise = (async () => {
        ort = loadOrt();
        return ort.InferenceSession.create(modelPath, { intraOpNumThreads: 1, interOpNumThreads: 1 });
      })().catch((err) => {
        failed = err instanceof Error ? err : new Error(String(err));
        log.warn('[vad] Silero VAD unavailable, the wake word falls back to loudness:', failed.message);
        throw failed;
      });
    }
    return sessionPromise;
  }

  function streamFor(id) {
    let s = streams.get(id);
    if (!s) {
      s = { state: null, context: new Float32Array(CONTEXT_SAMPLES), queue: Promise.resolve() };
      streams.set(id, s);
    }
    return s;
  }

  async function run(id, frame) {
    const sess = await session();
    const s = streamFor(id);
    if (!s.state) s.state = new ort.Tensor('float32', new Float32Array(2 * 1 * 128), [2, 1, 128]);
    const input = new Float32Array(CONTEXT_SAMPLES + FRAME_SAMPLES);
    input.set(s.context, 0);
    input.set(frame, CONTEXT_SAMPLES);
    s.context = frame.slice(FRAME_SAMPLES - CONTEXT_SAMPLES);
    const out = await sess.run({
      input: new ort.Tensor('float32', input, [1, CONTEXT_SAMPLES + FRAME_SAMPLES]),
      state: s.state,
      sr: new ort.Tensor('int64', BigInt64Array.from([BigInt(SAMPLE_RATE)]), []),
    });
    s.state = out.stateN;
    return out.output.data[0];
  }

  return {
    FRAME_SAMPLES,
    SAMPLE_RATE,

    /** Loads the model now (so the first frame isn't slow). Resolves false if it can't. */
    async warm() {
      try {
        await session();
        return true;
      } catch {
        return false;
      }
    },

    /**
     * Speech probability (0–1) for one 512-sample, 16 kHz frame of stream `id`.
     * Frames of one stream run in order. Rejects if the model can't run.
     */
    frame(id, samples) {
      if (!(samples instanceof Float32Array) || samples.length !== FRAME_SAMPLES) {
        return Promise.reject(new Error(`A VAD frame is ${FRAME_SAMPLES} float samples at ${SAMPLE_RATE} Hz`));
      }
      const s = streamFor(id);
      const result = s.queue.then(() => run(id, samples));
      s.queue = result.catch(() => {});
      return result;
    },

    /** Forget a stream's state (a new listener starts fresh). */
    reset(id) {
      streams.delete(id);
    },
  };
}

module.exports = { createSileroVad, FRAME_SAMPLES, SAMPLE_RATE };
