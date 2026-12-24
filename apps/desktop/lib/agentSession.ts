/**
 * Persist agent-mode thread + editor state per conversation so restarts
 * don't wipe the tool-use transcript, open tabs, or in-memory buffers.
 *
 * The durable copy is in SQLite (/api/storage/agent-sessions), which has no
 * size limit. localStorage keeps a second one: it is there at once on startup
 * and can be written while the page closes, but holds about 5 MB for all of
 * Marven, so threads SQLite already has are left out of it when it's full.
 */
import type { AgentMessage, EditorTab } from "@/types";
import { UNKNOWN_VERSION, type FileBuffer } from "@/lib/editorBuffers";
import i18n from "@/lib/i18n";
import { showNotice } from "@/lib/notices";

const STORAGE_KEY = "marven_agent_sessions_v1";
const CORRUPT_BACKUP_KEY = "marven_agent_sessions_corrupt_backup_v1";
/** What versions up to 2.28 put at the end of a buffer they had cut short to save space. */
const TRUNCATED_MARK = "\n/* …truncated for storage … */";
const LARGE_BUFFER_CHARS = 120_000;
const SYNC_URL = "/api/storage/agent-sessions";
const PUSH_DEBOUNCE_MS = 800;
const RETRY_MS = 10_000;
/** Browsers cap the body of a request that outlives its page at 64 KB. */
const KEEPALIVE_BODY_LIMIT = 60_000;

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

// ─── State ───────────────────────────────────────────────────────────────────

/** Every thread, as last saved. Null until first read. */
let sessions: AgentSessionsFile | null = null;
/** What localStorage held at startup, to tell what was added since. */
let loaded: AgentSessionsFile = {};
/** The session objects SQLite is known to hold; a changed one is a new object. */
let stored = new Map<string, PersistedAgentSession>();
/** Threads deleted while SQLite was still being read. */
let removed = new Set<string>();
/** False until SQLite has been read once: before that its copies may be newer, so nothing is sent. */
let hydrated = false;
let hydrating: Promise<void> | null = null;
let pushTimer: ReturnType<typeof setTimeout> | null = null;
let pushing: Promise<void> = Promise.resolve();
let keptLocally = true;
let warned = false;
let onAdopted: ((adopted: AdoptedSession[]) => void) | null = null;

function readLocal(): AgentSessionsFile {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as AgentSessionsFile;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) localStorage.setItem(CORRUPT_BACKUP_KEY, JSON.stringify({ raw, savedAt: new Date().toISOString() }));
    } catch {
      // Best effort only — recovery should never block app startup.
    }
    return {};
  }
}

/** Returns false when something SQLite doesn't have yet didn't fit. */
function writeLocal(data: AgentSessionsFile): boolean {
  const put = (file: AgentSessionsFile) => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(file));
      return true;
    } catch {
      return false;
    }
  };
  if (put(data)) return true;
  const unsent = Object.entries(data).filter(([id, s]) => stored.get(id) !== s);
  if (put(Object.fromEntries(unsent))) return true;
  // Leave out the largest buffers. One is never cut short: a restored half-file
  // could be saved over the whole one.
  put(Object.fromEntries(unsent.map(([id, s]) => [
    id,
    { ...s, buffers: s.buffers.filter((b) => b.content.length <= LARGE_BUFFER_CHARS) },
  ])));
  return false;
}

export function loadAgentSessionsFile(): AgentSessionsFile {
  if (typeof window === "undefined") return {};
  if (!sessions) {
    sessions = readLocal();
    loaded = sessions;
  }
  return sessions;
}

export function saveAgentSessionsFile(data: AgentSessionsFile): void {
  if (typeof window === "undefined") return;
  for (const id of Object.keys(loadAgentSessionsFile())) {
    if (id in data) continue;
    removed.add(id);
    stored.delete(id);
  }
  for (const id of Object.keys(data)) removed.delete(id);
  sessions = data;
  keptLocally = writeLocal(data);
  schedulePush(PUSH_DEBOUNCE_MS);
}

// ─── SQLite ──────────────────────────────────────────────────────────────────

/** A thread whose SQLite copy was newer than the one this window started with. */
export interface AdoptedSession {
  id: string;
  /** What to show: SQLite's copy plus anything added here since startup. */
  session: PersistedAgentSession;
  /** SQLite's copy alone, and what this window started with. */
  remote: PersistedAgentSession;
  loaded: PersistedAgentSession | undefined;
}

const time = (iso: string | undefined) => Date.parse(iso ?? "") || 0;

/** SQLite's thread, followed by the messages added in this window since it started. */
export function withNewMessages(
  remote: AgentMessage[],
  current: AgentMessage[],
  atStart: AgentMessage[] = [],
): AgentMessage[] {
  const known = new Set([...remote, ...atStart].map((m) => m.id));
  const added = current.filter((m) => !known.has(m.id));
  return added.length ? [...remote, ...added] : remote;
}

function mergeSession(
  remote: PersistedAgentSession,
  mine: PersistedAgentSession | undefined,
  atStart: PersistedAgentSession | undefined,
): PersistedAgentSession {
  if (!mine || mine === atStart) return remote;
  const messages = withNewMessages(remote.messages, mine.messages, atStart?.messages);
  const edited = mine.buffers.filter(
    (b) => !atStart?.buffers.some((o) => o.path === b.path && o.content === b.content),
  );
  if (messages === remote.messages && edited.length === 0) return remote;
  const paths = new Set(edited.map((b) => b.path));
  const tabs = remote.openTabs.filter((t) => t.kind !== "file" || !paths.has(t.path));
  return {
    messages,
    buffers: [...remote.buffers.filter((b) => !paths.has(b.path)), ...edited],
    openTabs: [...tabs, ...mine.openTabs.filter((t) => t.kind === "file" && paths.has(t.path))],
    activeTabIndex: remote.activeTabIndex,
    savedAt: new Date().toISOString(),
  };
}

/** Called with the threads SQLite had a newer copy of. Returns an unsubscribe function. */
export function onAgentSessionsAdopted(cb: (adopted: AdoptedSession[]) => void): () => void {
  onAdopted = cb;
  return () => { if (onAdopted === cb) onAdopted = null; };
}

/** Reads SQLite's copies (once; again after a failure) and takes the newer ones. */
export function hydrateAgentSessions(): Promise<void> {
  if (hydrated) return Promise.resolve();
  hydrating ??= (async () => {
    try {
      const res = await fetch(SYNC_URL);
      if (!res.ok) return;
      const data = (await res.json()) as { sessions?: AgentSessionsFile };
      if (!data.sessions || typeof data.sessions !== "object") return;
      let next = loadAgentSessionsFile();
      const adopted: AdoptedSession[] = [];
      for (const [id, raw] of Object.entries(data.sessions)) {
        if (removed.has(id) || !Array.isArray(raw?.messages)) continue;
        const remote = { ...raw, openTabs: raw.openTabs ?? [], buffers: raw.buffers ?? [], activeTabIndex: raw.activeTabIndex ?? -1 };
        const atStart = loaded[id];
        if (atStart && time(atStart.savedAt) >= time(remote.savedAt)) {
          if (next[id] === atStart && atStart.savedAt === remote.savedAt) stored.set(id, atStart);
          continue;
        }
        const session = mergeSession(remote, next[id], atStart);
        if (session === remote) stored.set(id, remote);
        next = { ...next, [id]: session };
        adopted.push({ id, session, remote, loaded: atStart });
      }
      sessions = next;
      hydrated = true;
      if (adopted.length) onAdopted?.(adopted);
      // Threads from before SQLite had them, and anything changed meanwhile.
      schedulePush(0);
    } catch {
      // Unreachable: localStorage carries on, and the next push tries again.
    } finally {
      hydrating = null;
    }
  })();
  return hydrating;
}

const unsentSessions = () => Object.entries(sessions ?? {}).filter(([id, s]) => stored.get(id) !== s);

async function push(): Promise<void> {
  await hydrateAgentSessions();
  const unsent = unsentSessions();
  if (unsent.length === 0) return;
  let ok = false;
  if (hydrated) {
    try {
      const res = await fetch(SYNC_URL, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessions: Object.fromEntries(unsent) }),
      });
      ok = res.ok;
    } catch {
      ok = false;
    }
  }
  if (ok) {
    for (const [id, s] of unsent) if (sessions && id in sessions) stored.set(id, s);
    warned = false;
    return;
  }
  // Not a problem yet when localStorage has it; otherwise it's nowhere.
  if (keptLocally) return;
  if (!warned) showNotice({ tone: "error", text: i18n.t("agentThreads.notSaved") });
  warned = true;
  schedulePush(RETRY_MS);
}

function schedulePush(delay: number): void {
  if (pushTimer || typeof fetch !== "function") return;
  pushTimer = setTimeout(() => {
    pushTimer = null;
    void sendAgentSessionsNow();
  }, delay);
}

/** Sends what SQLite doesn't have yet and resolves once it does. Used before quitting. */
export function sendAgentSessionsNow(): Promise<void> {
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = null;
  // One at a time, so that an older copy can't arrive after a newer one.
  pushing = pushing.then(push, push);
  return pushing;
}

/** While the page closes: best effort, as localStorage normally has it too. */
export function sendAgentSessionsOnClose(): void {
  const unsent = unsentSessions();
  if (!hydrated || unsent.length === 0 || typeof fetch !== "function") return;
  const body = JSON.stringify({ sessions: Object.fromEntries(unsent) });
  if (body.length > KEEPALIVE_BODY_LIMIT) return;
  void fetch(SYNC_URL, { method: "PUT", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => {});
}

/** Test-only: forget module state, as a restart would. */
export function __resetAgentSessionsForTests(): void {
  if (pushTimer) clearTimeout(pushTimer);
  sessions = null;
  loaded = {};
  stored = new Map();
  removed = new Set();
  hydrated = false;
  hydrating = null;
  pushTimer = null;
  pushing = Promise.resolve();
  keptLocally = true;
  warned = false;
  onAdopted = null;
}

// ─── Buffers and entries ─────────────────────────────────────────────────────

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
