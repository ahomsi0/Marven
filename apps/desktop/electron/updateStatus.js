// What the updater last reported, kept so a window that opens later still learns
// that an update is waiting. Once one is downloaded, the regular checks that
// follow (nothing newer, no internet) don't take that away; only a newer
// download replaces it.

// The updater's own speed is the average since the download began. The time left
// follows the last few seconds instead, so it reacts when the connection changes.
const RECENT_MS = 10_000;
const MIN_MEASURE_MS = 2_000;
// The updater says nothing while no data arrives.
const STALLED_MS = 10_000;

function createUpdateStatus(send) {
  let status = null;
  let samples = [];
  let stallTimer = null;

  function measure({ transferred, total, bytesPerSecond }) {
    const now = Date.now();
    // Fewer bytes than before: the download started over.
    if (samples.length && transferred < samples.at(-1).transferred) samples = [];
    samples = [...samples, { at: now, transferred }].filter((s) => now - s.at <= RECENT_MS);
    const elapsed = now - samples[0].at;
    const speed = elapsed >= MIN_MEASURE_MS
      ? Math.round((transferred - samples[0].transferred) / (elapsed / 1000))
      : bytesPerSecond;
    return { bytesPerSecond: speed, secondsLeft: speed > 0 ? Math.max(0, (total - transferred) / speed) : undefined };
  }

  function show(next) {
    // Progress reports don't say which version they're about.
    if (status?.type !== 'ready' || next.type === 'ready') status = { version: status?.version, ...next };
    send(status);
  }

  return {
    current: () => status,
    report(next) {
      clearTimeout(stallTimer);
      if (next.type !== 'progress') {
        samples = [];
        show(next);
        return;
      }
      const progress = { ...next, ...measure(next) };
      show(progress);
      if (next.transferred < next.total) {
        stallTimer = setTimeout(() => {
          show({ ...progress, bytesPerSecond: 0, secondsLeft: undefined, stalled: true });
        }, STALLED_MS);
      }
    },
  };
}

module.exports = { createUpdateStatus };
