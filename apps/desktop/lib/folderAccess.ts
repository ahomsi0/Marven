"use client";

import {
  folderAccessCeiling,
  folderAccessMap,
  stricterProfile,
  type AgentSafetyProfile,
  type FolderAccessMap,
  type FolderAccessSettings,
} from "@/lib/agent/safety";
import { isWorkspaceTrusted, setWorkspaceTrusted, trustedWorkspaces } from "@/lib/workspaceTrust";

// What the agent may do in each folder, chosen beside the message box. The
// desktop app keeps it in its settings file, where the server reads and
// enforces it (lib/agent/serverSafetyProfile.ts). In a plain browser, during
// development, it's kept in localStorage.

const DEV_KEY = "marven_folder_access_v1";
/** An old switch that asked before writing files even where everything else was allowed. */
const OLD_ASK_KEY = "agentRequireWriteApproval";

interface SettingsBridge {
  getSettings?: () => Promise<FolderAccessSettings>;
  saveSettings?: (patch: Record<string, unknown>) => Promise<unknown>;
}
const bridge = () => (window as unknown as { marvenElectron?: SettingsBridge }).marvenElectron;

/** The saved choices. Throws if the app's settings can't be read. */
export async function readFolderAccessSettings(): Promise<FolderAccessSettings> {
  const read = bridge()?.getSettings;
  if (read) return (await read()) ?? {};
  try {
    return { agentFolderAccess: JSON.parse(localStorage.getItem(DEV_KEY) ?? "null") };
  } catch {
    return {};
  }
}

/** What the agent may do in `root`: the user's choice for it, and read-only for a folder it hasn't been allowed into. */
export function folderAccess(settings: FolderAccessSettings, root: string | null): AgentSafetyProfile {
  if (!root) return "read-only";
  const map = folderAccessMap(settings);
  if (map && Object.hasOwn(map, root)) return map[root];
  if (!isWorkspaceTrusted(root)) return "read-only";
  const level = folderAccessCeiling(settings, root);
  return localStorage.getItem(OLD_ASK_KEY) === "true" ? stricterProfile(level, "ask-before-write") : level;
}

export async function saveFolderAccess(root: string, level: AgentSafetyProfile): Promise<void> {
  const settings = await readFolderAccessSettings();
  // The first choice also writes down what every other folder has now, so
  // choosing for one never changes another.
  const map: FolderAccessMap =
    folderAccessMap(settings) ?? Object.fromEntries(trustedWorkspaces().map((other) => [other, folderAccess(settings, other)]));
  map[root] = level;
  const save = bridge()?.saveSettings;
  if (save) {
    // "Read only everywhere" was the old setting; it still stops Mini Me from building.
    const lift = level !== "read-only" && settings.agentSafetyProfile === "read-only";
    await save({ agentFolderAccess: map, ...(lift ? { agentSafetyProfile: "ask-before-write" } : {}) });
  } else {
    localStorage.setItem(DEV_KEY, JSON.stringify(map));
  }
  setWorkspaceTrusted(root, level !== "read-only");
  window.dispatchEvent(new Event("marven:settings-changed"));
}
