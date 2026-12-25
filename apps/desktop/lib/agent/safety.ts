// "ask-before-command" used to be a fourth profile, but it asked about exactly
// the same things as "ask-before-write" (writes, commands, Git, MCP). Saved
// settings that still say it are read as "ask-before-write".
export type AgentSafetyProfile = "read-only" | "ask-before-write" | "trusted";

export const DEFAULT_AGENT_SAFETY_PROFILE: AgentSafetyProfile = "ask-before-write";

/** Strictest first. */
export const AGENT_SAFETY_PROFILES: readonly AgentSafetyProfile[] = ["read-only", "ask-before-write", "trusted"];

export function normalizeAgentSafetyProfile(value: unknown): AgentSafetyProfile {
  if (value === "ask-before-command") return "ask-before-write";
  return value === "read-only" || value === "ask-before-write" || value === "trusted"
    ? value
    : DEFAULT_AGENT_SAFETY_PROFILE;
}

export function stricterProfile(a: AgentSafetyProfile, b: AgentSafetyProfile): AgentSafetyProfile {
  return AGENT_SAFETY_PROFILES.indexOf(a) <= AGENT_SAFETY_PROFILES.indexOf(b) ? a : b;
}

/** The parts of settings.json that say what the agent may do. */
export interface FolderAccessSettings {
  /** The one setting for every folder that came before `agentFolderAccess`. */
  agentSafetyProfile?: unknown;
  /** What the user chose for each folder, by its full path. */
  agentFolderAccess?: unknown;
}

export type FolderAccessMap = Record<string, AgentSafetyProfile>;

/** The per-folder choices, or null if none was ever saved. Unknown values count as read-only. */
export function folderAccessMap(settings: FolderAccessSettings | null | undefined): FolderAccessMap | null {
  const raw = settings?.agentFolderAccess;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  return Object.fromEntries(
    Object.entries(raw).map(([root, level]) => [root, AGENT_SAFETY_PROFILES.includes(level as AgentSafetyProfile) ? (level as AgentSafetyProfile) : "read-only"]),
  );
}

/**
 * The most the agent may do in `root`. A folder without a choice of its own
 * is never more than "ask": before any choice was saved, the old setting for
 * every folder still counts.
 */
export function folderAccessCeiling(settings: FolderAccessSettings | null | undefined, root: string): AgentSafetyProfile {
  const map = folderAccessMap(settings);
  if (map && Object.hasOwn(map, root)) return map[root];
  const general = normalizeAgentSafetyProfile(settings?.agentSafetyProfile);
  return map ? stricterProfile(general, "ask-before-write") : general;
}
