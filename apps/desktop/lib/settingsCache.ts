"use client";

// One shared read of the Electron settings for components that only need a
// value or two. Each chat message used to make its own IPC call (which also
// carries every setting back), so a 300-message chat made 300 calls.

type Settings = Record<string, unknown>;

let cached: Promise<Settings | null> | null = null;
let listening = false;

function bridge(): { getSettings?: () => Promise<Settings> } | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as { marvenElectron?: { getSettings?: () => Promise<Settings> } }).marvenElectron ?? null;
}

/** The current settings, read at most once until they change. */
export function getSettingsCached(): Promise<Settings | null> {
  const api = bridge();
  if (!api?.getSettings) return Promise.resolve(null);
  if (!listening) {
    listening = true;
    window.addEventListener("marven:settings-changed", () => {
      cached = null;
    });
  }
  if (!cached) {
    cached = api.getSettings().catch(() => {
      cached = null;
      return null;
    });
  }
  return cached;
}

/** Test-only. */
export function __resetSettingsCache(): void {
  cached = null;
}
