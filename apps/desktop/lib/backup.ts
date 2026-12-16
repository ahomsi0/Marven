"use client";

// Backing up everything a user has written in Marven to one file, and putting
// it back. A backup holds chats and agent threads (with their folders), the
// agent's per-thread state, memories, prompt templates, custom shortcuts,
// connectors (MCP servers), the system prompt and the profile. Settings and
// API keys are not included: they live in the app's settings file and keys
// must never end up in a file people pass around.
//
// Restoring merges instead of replacing: nothing already in Marven is lost. A
// chat in both places keeps whichever copy was changed last.

import type { Conversation, ConversationFolder, CustomShortcut, MCPServer, PromptTemplate } from "@/types";

export const BACKUP_FORMAT = "marven-backup";
export const BACKUP_VERSION = 1;

/** localStorage keys whose contents go into a backup. */
export const BACKUP_KEYS = {
  conversations: "marven_conversations",
  folders: "marven_conversation_folders",
  agentSessions: "marven_agent_sessions_v1",
  memories: "marven_memories",
  promptTemplates: "marven_prompt_templates",
  customShortcuts: "marven_custom_shortcuts",
  mcpServers: "marven_mcp_servers",
  systemPrompt: "marven-system-prompt",
  userProfile: "marven_user_profile",
} as const;

export interface BackupData {
  conversations: Conversation[];
  folders: ConversationFolder[];
  /** Per-conversation agent state (thread, open tabs), keyed by conversation id. */
  agentSessions: Record<string, unknown>;
  memories: string[];
  promptTemplates: PromptTemplate[];
  customShortcuts: CustomShortcut[];
  mcpServers: MCPServer[];
  systemPrompt: string;
  userProfile: unknown;
}

export interface MarvenBackup {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  appVersion?: string;
  data: BackupData;
}

function readJson<T>(storage: Storage, key: string, fallback: T): T {
  try {
    const raw = storage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

/** Everything in a backup, read from local storage. */
export function collectBackup(storage: Storage, appVersion?: string, now = new Date()): MarvenBackup {
  const asArray = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
  const sessions = readJson<unknown>(storage, BACKUP_KEYS.agentSessions, {});
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    ...(appVersion ? { appVersion } : {}),
    data: {
      conversations: asArray(readJson(storage, BACKUP_KEYS.conversations, [])),
      folders: asArray(readJson(storage, BACKUP_KEYS.folders, [])),
      agentSessions: sessions && typeof sessions === "object" && !Array.isArray(sessions) ? (sessions as Record<string, unknown>) : {},
      memories: asArray<unknown>(readJson(storage, BACKUP_KEYS.memories, [])).filter((m): m is string => typeof m === "string"),
      promptTemplates: asArray(readJson(storage, BACKUP_KEYS.promptTemplates, [])),
      customShortcuts: asArray(readJson(storage, BACKUP_KEYS.customShortcuts, [])),
      mcpServers: asArray(readJson(storage, BACKUP_KEYS.mcpServers, [])),
      systemPrompt: storage.getItem(BACKUP_KEYS.systemPrompt) ?? "",
      userProfile: readJson<unknown>(storage, BACKUP_KEYS.userProfile, null),
    },
  };
}

/** A file name like marven-backup-2026-12-16.json. */
export function backupFileName(now = new Date()): string {
  return `marven-backup-${now.toISOString().slice(0, 10)}.json`;
}

export class BackupError extends Error {}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * Reads a backup file. Throws BackupError with a message for the user when it
 * isn't a Marven backup or comes from a newer version than this app knows.
 */
export function parseBackup(text: string): MarvenBackup {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new BackupError("That file isn't a Marven backup (it isn't valid JSON).");
  }
  if (!isObj(parsed) || parsed.format !== BACKUP_FORMAT || !isObj(parsed.data)) {
    throw new BackupError("That file isn't a Marven backup.");
  }
  if (typeof parsed.version !== "number" || parsed.version > BACKUP_VERSION) {
    throw new BackupError("This backup was made by a newer version of Marven. Update Marven, then try again.");
  }
  const d = parsed.data;
  const arr = <T,>(v: unknown, ok: (x: unknown) => boolean): T[] => (Array.isArray(v) ? (v.filter(ok) as T[]) : []);
  const hasId = (x: unknown) => isObj(x) && typeof x.id === "string" && x.id.length > 0;
  return {
    format: BACKUP_FORMAT,
    version: parsed.version,
    exportedAt: typeof parsed.exportedAt === "string" ? parsed.exportedAt : "",
    ...(typeof parsed.appVersion === "string" ? { appVersion: parsed.appVersion } : {}),
    data: {
      conversations: arr<Conversation>(d.conversations, (x) => hasId(x) && Array.isArray((x as { messages?: unknown }).messages)),
      folders: arr<ConversationFolder>(d.folders, hasId),
      agentSessions: isObj(d.agentSessions) ? d.agentSessions : {},
      memories: arr<string>(d.memories, (x) => typeof x === "string"),
      promptTemplates: arr<PromptTemplate>(d.promptTemplates, hasId),
      customShortcuts: arr<CustomShortcut>(d.customShortcuts, (x) => isObj(x) && typeof x.trigger === "string" && typeof x.url === "string"),
      mcpServers: arr<MCPServer>(d.mcpServers, hasId),
      systemPrompt: typeof d.systemPrompt === "string" ? d.systemPrompt : "",
      userProfile: d.userProfile ?? null,
    },
  };
}

const time = (iso: string | undefined) => Date.parse(iso ?? "") || 0;

/** Merges imported chats into the current ones. A chat in both keeps the copy changed last. */
export function mergeConversationsForImport(
  current: Conversation[],
  imported: Conversation[],
): { conversations: Conversation[]; added: number; updated: number } {
  const byId = new Map(current.map((c) => [c.id, c]));
  let added = 0;
  let updated = 0;
  for (const c of imported) {
    const mine = byId.get(c.id);
    if (!mine) {
      byId.set(c.id, c);
      added++;
    } else if (time(c.updatedAt) > time(mine.updatedAt)) {
      byId.set(c.id, c);
      updated++;
    }
  }
  // Keep the current order, with new chats after.
  const seen = new Set<string>();
  const out: Conversation[] = [];
  for (const c of current) {
    out.push(byId.get(c.id)!);
    seen.add(c.id);
  }
  for (const c of imported) if (!seen.has(c.id) && byId.get(c.id) === c) out.push(c);
  return { conversations: out, added, updated };
}

/** Adds imported items whose key isn't already present; existing ones are kept as they are. */
export function addMissing<T>(current: T[], imported: T[], key: (x: T) => string): { items: T[]; added: number } {
  const have = new Set(current.map(key));
  const extra = imported.filter((x) => !have.has(key(x)));
  return { items: [...current, ...extra], added: extra.length };
}

/** Memories are plain strings: add the ones not already there. */
export function mergeMemories(current: string[], imported: string[]): { items: string[]; added: number } {
  const have = new Set(current);
  const extra = [...new Set(imported)].filter((m) => !have.has(m));
  return { items: [...current, ...extra], added: extra.length };
}

/**
 * Agent state for imported threads: kept where this install has none for that
 * thread, or where the imported thread itself was the newer copy.
 */
export function mergeAgentSessions(
  current: Record<string, unknown>,
  imported: Record<string, unknown>,
  newerFromBackup: Set<string>,
): Record<string, unknown> {
  const out = { ...current };
  for (const [id, session] of Object.entries(imported)) {
    if (!(id in out) || newerFromBackup.has(id)) out[id] = session;
  }
  return out;
}

/** Imported connectors are never trusted: their commands must be approved again on this computer. */
export function untrustConnectors(servers: MCPServer[]): MCPServer[] {
  return servers.map((s) => ({ ...s, trusted: false, enabled: false }));
}

/** One line for the user about what a restore did. */
export function describeRestore(r: { added: number; updated: number; folders: number; other: number }): string {
  const parts: string[] = [];
  if (r.added) parts.push(`${r.added} chat${r.added === 1 ? "" : "s"} added`);
  if (r.updated) parts.push(`${r.updated} updated with a newer copy`);
  if (r.folders) parts.push(`${r.folders} folder${r.folders === 1 ? "" : "s"}`);
  if (r.other) parts.push(`${r.other} other item${r.other === 1 ? "" : "s"} (memories, templates, shortcuts, connectors)`);
  return parts.length ? `Restored: ${parts.join(", ")}.` : "Nothing new to restore: everything in this backup is already in Marven.";
}

// ─── Talking to the main window ──────────────────────────────────────────────
// Chats live in the main window's state (and are saved from there), so the
// Settings panel asks the page to make or restore a backup through these
// window events instead of touching storage itself.

export const BACKUP_EXPORT_EVENT = "marven:backup-export";
export const BACKUP_RESTORE_EVENT = "marven:backup-restore";

export interface BackupExportRequest {
  /** Called with the backup once pending saves are written. */
  onReady: (backup: MarvenBackup) => void;
}

export interface BackupRestoreRequest {
  backup: MarvenBackup;
  /** Called with a one-line summary for the user. */
  onDone: (summary: string) => void;
}
