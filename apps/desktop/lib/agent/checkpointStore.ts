// Checkpoint store: "before" snapshots of files the agent is about to modify,
// grouped into turns (one agent run each), so a whole turn can be reviewed as
// one diff and undone, and earlier turns after it.
//
// Backed by globalThis so every route bundle shares the same state even if
// Next.js re-imports this module (HMR, route splitting) — same rationale as
// lib/agent/approvals.ts. When MARVEN_USER_DATA is set (the packaged app) the
// turns are also saved to disk, so undo survives a restart.

import fs from "fs";
import path from "path";
import { readFile } from "fs/promises";

export const CHECKPOINT_TOO_LARGE = "<too large to snapshot>";

/** Turns kept per workspace folder. */
export const MAX_TURNS_PER_ROOT = 20;
/** Snapshot bytes kept in all, oldest turns dropped first. */
export const MAX_TOTAL_BYTES = 50 * 1024 * 1024;

interface Turn {
  id: string;
  workspaceRoot: string;
  startedAt: number;
  /** path → content before the turn first touched it (null: didn't exist). */
  files: Map<string, string | null>;
  /** path → content when the turn ended (null: gone), for spotting later edits. */
  after: Map<string, string | null>;
}

export interface TurnFile {
  path: string;
  before: string | null;
  /** The file when the turn ended; undefined while the turn is still running. */
  after?: string | null;
}
export interface TurnSummary {
  id: string;
  workspaceRoot: string;
  startedAt: number;
  running: boolean;
  files: TurnFile[];
}

interface Store {
  turns: Turn[];
  runs: Map<string, number>;
  loaded: boolean;
  saveTimer: ReturnType<typeof setTimeout> | null;
}

const g = globalThis as typeof globalThis & { __marvenCheckpointStore?: Store };
if (!g.__marvenCheckpointStore) {
  g.__marvenCheckpointStore = { turns: [], runs: new Map(), loaded: false, saveTimer: null };
}
const store = g.__marvenCheckpointStore;

// ── Persistence ─────────────────────────────────────────────────────────────

function storePath(): string | null {
  const base = process.env.MARVEN_USER_DATA;
  return base ? path.join(base, "agent-undo.json") : null;
}

interface SavedTurn {
  id: string;
  workspaceRoot: string;
  startedAt: number;
  files: [string, string | null][];
  after: [string, string | null][];
}

function load(): void {
  if (store.loaded) return;
  store.loaded = true;
  const file = storePath();
  if (!file) return;
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8")) as { version?: number; turns?: SavedTurn[] };
    if (data.version !== 1 || !Array.isArray(data.turns)) return;
    const saved = data.turns
      .filter((t) => t && typeof t.id === "string" && Array.isArray(t.files))
      .map((t) => ({
        id: t.id,
        workspaceRoot: String(t.workspaceRoot ?? ""),
        startedAt: Number(t.startedAt) || 0,
        files: new Map(t.files),
        after: new Map(Array.isArray(t.after) ? t.after : []),
      }));
    // Anything recorded before the file was read stays newest.
    store.turns = [...saved, ...store.turns];
  } catch {
    // Missing or unreadable: start empty.
  }
}

function saveSoon(): void {
  const file = storePath();
  if (!file) return;
  if (store.saveTimer) clearTimeout(store.saveTimer);
  store.saveTimer = setTimeout(() => {
    store.saveTimer = null;
    saveNow();
  }, 300);
  (store.saveTimer as { unref?: () => void }).unref?.();
}

export function saveNow(): void {
  const file = storePath();
  if (!file) return;
  const data = {
    version: 1,
    turns: store.turns
      .filter((t) => t.files.size > 0)
      .map((t): SavedTurn => ({
        id: t.id,
        workspaceRoot: t.workspaceRoot,
        startedAt: t.startedAt,
        files: [...t.files],
        after: [...t.after],
      })),
  };
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch {
    // Undo history is a convenience; a failed save must not break a run.
  }
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function inside(p: string, root: string): boolean {
  if (!root) return false;
  const prefix = root.endsWith("/") || root.endsWith("\\") ? root : root + path.sep;
  return p === root || p.startsWith(prefix) || p.startsWith(root + "/");
}

/** The newest turn that speaks for `p`: its folder's latest turn, or one holding it. */
function turnFor(p: string): Turn | undefined {
  load();
  for (let i = store.turns.length - 1; i >= 0; i--) {
    const t = store.turns[i];
    if (inside(p, t.workspaceRoot) || t.files.has(p)) return t;
  }
  return undefined;
}

function newTurn(workspaceRoot: string): Turn {
  const t: Turn = {
    id: `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
    workspaceRoot,
    startedAt: Date.now(),
    files: new Map(),
    after: new Map(),
  };
  store.turns.push(t);
  return t;
}

function size(t: Turn): number {
  let n = 0;
  for (const v of t.files.values()) n += v?.length ?? 0;
  for (const v of t.after.values()) n += v?.length ?? 0;
  return n;
}

function prune(): void {
  const running = (t: Turn) => isRunning(t);
  // Empty turns hold nothing to undo. A folder's newest one stays: it marks
  // that the earlier turns are finished.
  store.turns = store.turns.filter((t) => t.files.size > 0 || latestTurn(t.workspaceRoot) === t);
  const perRoot = new Map<string, number>();
  for (let i = store.turns.length - 1; i >= 0; i--) {
    const root = store.turns[i].workspaceRoot;
    const n = (perRoot.get(root) ?? 0) + 1;
    perRoot.set(root, n);
    if (n > MAX_TURNS_PER_ROOT) store.turns.splice(i, 1);
  }
  let total = store.turns.reduce((s, t) => s + size(t), 0);
  while (total > MAX_TOTAL_BYTES && store.turns.length > 1 && !running(store.turns[0])) {
    total -= size(store.turns[0]);
    store.turns.shift();
  }
}

function latestTurn(workspaceRoot: string): Turn | undefined {
  for (let i = store.turns.length - 1; i >= 0; i--) {
    if (store.turns[i].workspaceRoot === workspaceRoot) return store.turns[i];
  }
  return undefined;
}

// ── Recording (the agent loop) ──────────────────────────────────────────────

export function recordCheckpoint(
  p: string,
  before: string | null,
  workspaceRoot?: string,
): void {
  load();
  const root = workspaceRoot ?? "";
  let t = root ? latestTurn(root) : turnFor(p);
  if (!t || (root && (store.runs.get(root) ?? 0) === 0 && t.after.size > 0)) t = newTurn(root);
  if (!t.files.has(p)) {
    t.files.set(p, before);
    saveSoon();
  }
}

/** The file before the current turn touched it; undefined when it hasn't. */
export function getCheckpoint(p: string): string | null | undefined {
  return turnFor(p)?.files.get(p);
}

/** Whether any saved turn has a snapshot of `p`. */
export function isTrackedPath(p: string): boolean {
  load();
  return store.turns.some((t) => t.files.has(p));
}

/** Remove the turns of `workspaceRoot` (or all of them). */
export function clearCheckpoints(workspaceRoot?: string): void {
  load();
  if (!workspaceRoot) store.turns = [];
  else store.turns = store.turns.filter((t) => t.workspaceRoot !== workspaceRoot && !inside(t.workspaceRoot, workspaceRoot));
  saveSoon();
}

/** Paths in each folder's latest turn. */
export function listCheckpoints(): string[] {
  load();
  const seen = new Set<string>();
  const out: string[] = [];
  for (let i = store.turns.length - 1; i >= 0; i--) {
    const t = store.turns[i];
    if (seen.has(t.workspaceRoot)) continue;
    seen.add(t.workspaceRoot);
    out.push(...t.files.keys());
  }
  return out;
}

/** The workspace root a checkpoint was recorded under ("" when unknown). */
export function getCheckpointWorkspaceRoot(p: string): string {
  return turnFor(p)?.workspaceRoot ?? "";
}

/**
 * Call when an agent run starts: it opens a new turn unless another run in
 * the same folder is still going (they share it). Returns the end function,
 * which notes how each file was left so later edits can be spotted.
 */
export function beginCheckpointRun(workspaceRoot: string): () => void {
  load();
  const running = store.runs.get(workspaceRoot) ?? 0;
  if (running === 0) newTurn(workspaceRoot);
  store.runs.set(workspaceRoot, running + 1);
  const turn = latestTurn(workspaceRoot)!;
  prune();
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    const left = (store.runs.get(workspaceRoot) ?? 1) - 1;
    if (left <= 0) store.runs.delete(workspaceRoot);
    else store.runs.set(workspaceRoot, left);
    if (left <= 0) void snapshotAfter(turn);
  };
}

async function snapshotAfter(t: Turn): Promise<void> {
  for (const p of t.files.keys()) {
    try {
      const content = await readFile(p, "utf8");
      t.after.set(p, content.length <= 1_000_000 ? content : CHECKPOINT_TOO_LARGE);
    } catch {
      t.after.set(p, null);
    }
  }
  prune();
  saveSoon();
}

// ── Review and undo ─────────────────────────────────────────────────────────

/** Turns for `workspaceRoot`, newest first. */
export function listTurns(workspaceRoot: string): TurnSummary[] {
  load();
  return store.turns
    .filter((t) => t.workspaceRoot === workspaceRoot && t.files.size > 0)
    .reverse()
    .map((t) => ({
      id: t.id,
      workspaceRoot: t.workspaceRoot,
      startedAt: t.startedAt,
      running: isRunning(t),
      files: [...t.files].map(([p, before]) => ({
        path: p,
        before,
        ...(t.after.has(p) ? { after: t.after.get(p) } : {}),
      })),
    }));
}

function isRunning(t: Turn): boolean {
  return (store.runs.get(t.workspaceRoot) ?? 0) > 0 && latestTurn(t.workspaceRoot) === t;
}

export type UndoCheck =
  | { ok: true; turn: TurnSummary }
  | { ok: false; status: 404 | 409; error: string };

/** Whether `turnId` can be undone now: it must be its folder's newest turn with changes, and finished. */
export function checkUndoTurn(turnId: string): UndoCheck {
  load();
  const t = store.turns.find((x) => x.id === turnId);
  if (!t) return { ok: false, status: 404, error: "That turn is no longer in the undo history" };
  if (isRunning(t)) return { ok: false, status: 409, error: "The agent is still working on this turn" };
  const newer = store.turns.filter((x) => x.workspaceRoot === t.workspaceRoot && x.files.size > 0);
  if (newer[newer.length - 1] !== t) {
    return { ok: false, status: 409, error: "Undo the later turns first" };
  }
  return { ok: true, turn: listTurns(t.workspaceRoot).find((x) => x.id === turnId)! };
}

/** Forget a turn once it has been undone. */
export function dropTurn(turnId: string): void {
  load();
  store.turns = store.turns.filter((t) => t.id !== turnId);
  saveSoon();
}
