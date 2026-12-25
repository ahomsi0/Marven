// Server-side source of truth for what the agent may do in a folder.
//
// The window says which level it wants with every /api/agent/stream request,
// but any caller that can reach the local API could claim "trusted" and skip
// every approval. The user's choice is saved by the Electron main process in
// userData/settings.json, and the Next.js server runs inside that process, so
// it reads the same file and never allows more than what's saved there.
//
// Without MARVEN_USER_DATA (plain `next dev` outside Electron) the requested
// level is used as it is, to keep development working.

import fs from "fs";
import path from "path";
import {
  folderAccessCeiling,
  folderAccessMap,
  normalizeAgentSafetyProfile,
  stricterProfile,
  type AgentSafetyProfile,
  type FolderAccessSettings,
} from "@/lib/agent/safety";

function readStoredSettings(): FolderAccessSettings | null {
  const userData = process.env.MARVEN_USER_DATA;
  if (!userData) return null;
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(userData, "settings.json"), "utf8"));
    if (!parsed || typeof parsed !== "object") return null;
    const settings = parsed as FolderAccessSettings;
    const map = folderAccessMap(settings);
    if (!map) return settings;
    // The window saves a folder's path as it was opened; requests use the
    // resolved one. Two spellings of one folder: the stricter choice counts.
    const byRoot = new Map<string, AgentSafetyProfile>();
    for (const [root, level] of Object.entries(map)) {
      const key = path.resolve(root);
      byRoot.set(key, stricterProfile(level, byRoot.get(key) ?? level));
    }
    return { ...settings, agentFolderAccess: Object.fromEntries(byRoot) };
  } catch {
    return null; // missing or damaged
  }
}

/** The level for a request about `root`: what was asked for, but never more than what's saved. */
export function effectiveAgentSafetyProfile(requested: AgentSafetyProfile | undefined, root: string): AgentSafetyProfile {
  const wanted = normalizeAgentSafetyProfile(requested);
  if (!process.env.MARVEN_USER_DATA) return wanted;
  return stricterProfile(wanted, folderAccessCeiling(readStoredSettings(), path.resolve(root)));
}
