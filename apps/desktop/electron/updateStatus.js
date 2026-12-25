// What the updater last reported, kept so a window that opens later still learns
// that an update is waiting. Once one is downloaded, the regular checks that
// follow (nothing newer, no internet) don't take that away; only a newer
// download replaces it.

function createUpdateStatus(send) {
  let status = null;
  return {
    current: () => status,
    report(next) {
      // Progress reports don't say which version they're about.
      if (status?.type !== 'ready' || next.type === 'ready') status = { version: status?.version, ...next };
      send(status);
    },
  };
}

module.exports = { createUpdateStatus };
