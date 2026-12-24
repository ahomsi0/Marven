/**
 * Persist agent-mode thread + editor state per conversation so restarts
 * don't wipe the tool-use transcript, open tabs, or in-memory buffers.
 */
import type { AgentMessage, EditorTab } from "@/types";
import { UNKNOWN_VERSION, type FileBuffer } from "@/lib/editorBuffers";

const STORAGE_KEY = "marven_agent_sessions_v1";
const CORRUPT_BACKUP_KEY = "marven_agent_sessions_corrupt_backup_v1";
/** What versions up to 2.28 put at the end of a buffer they had cut short to save space. */
const TRUNCATED_MARK = "\n/* …truncated for storage … */";
const LARGE_BUFFER_CHARS = 120_000;

export interface SerializedBufferEntry {
  path: string;
  content: string;
  dirty: boolean;
  root?: string | null;
  version?: string;
}

export interface PersistedAgentSession {
  messages: AgentMessage[];
  openTabs: EditorTab[];
  activeTabIndex: number;
  buffers: SerializedBufferEntry[];
  savedAt: string;
}

export type AgentSessionsFile = Record<string, PersistedAgentSession>;

function emptySessions(): AgentSessionsFile {
  return {};
}

export function loadAgentSessionsFile(): AgentSessionsFile {
  if (typeof window === "undefined") return emptySessions();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptySessions();
    const parsed = JSON.parse(raw) as AgentSessionsFile;
    return parsed && typeof parsed === "object" ? parsed : emptySessions();
  } catch {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) localStorage.setItem(CORRUPT_BACKUP_KEY, JSON.stringify({ raw, savedAt: new Date().toISOString() }));
    } catch {
      // Best effort only — recovery should never block app startup.
    }
    return emptySessions();
  }
}

export function saveAgentSessionsFile(data: AgentSessionsFile): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Quota — best effort: leave out the largest buffers and retry once. A
    // buffer is never cut short: a restored half-file could be saved over the
    // whole one. The quit prompt still lists the edits left out here.
    try {
      const slim: AgentSessionsFile = {};
      for (const [id, s] of Object.entries(data)) {
        slim[id] = { ...s, buffers: s.buffers.filter((b) => b.content.length <= LARGE_BUFFER_CHARS) };
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(slim));
    } catch {
      /* ignore */
    }
  }
}

/** Unsaved edits only: files without any are read from disk again when restored. */
export function buffersToEntries(m: ReadonlyMap<string, FileBuffer>): SerializedBufferEntry[] {
  const out: SerializedBufferEntry[] = [];
  for (const [path, v] of m.entries()) {
    if (v.dirty) out.push({ path, content: v.content, dirty: true, root: v.root, version: v.version });
  }
  return out;
}

export function entriesToBuffers(entries: SerializedBufferEntry[]): Map<string, FileBuffer> {
  const next = new Map<string, FileBuffer>();
  for (const e of entries) {
    if (!e.dirty || e.content.endsWith(TRUNCATED_MARK)) continue;
    next.set(e.path, {
      content: e.content,
      dirty: true,
      loading: false,
      root: e.root,
      // Saved by a version that didn't record it: ask before replacing the file.
      version: e.version ?? UNKNOWN_VERSION,
    });
  }
  return next;
}

export function upsertPersistedSession(
  file: AgentSessionsFile,
  conversationId: string,
  session: Omit<PersistedAgentSession, "savedAt">,
): AgentSessionsFile {
  return {
    ...file,
    [conversationId]: {
      ...session,
      savedAt: new Date().toISOString(),
    },
  };
}

export function removePersistedSession(
  file: AgentSessionsFile,
  conversationId: string,
): AgentSessionsFile {
  const next = { ...file };
  delete next[conversationId];
  return next;
}
