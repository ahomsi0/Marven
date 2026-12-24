// The last few search-and-replace runs, so they can be undone. Kept in memory
// only: undo is offered right after a replace, not across restarts.

import type { Buffer } from "buffer";

export interface ReplacedFile {
  path: string;
  before: Buffer;
  /** fileVersion() of what was written; undo leaves a file alone when it no longer matches. */
  after: string;
}
interface Entry {
  id: string;
  root: string;
  files: ReplacedFile[];
}

const MAX_ENTRIES = 5;
export const MAX_UNDO_BYTES = 100 * 1024 * 1024;

// On globalThis so that every route bundle shares it (see lib/agent/checkpointStore.ts).
const g = globalThis as typeof globalThis & { __marvenReplaceUndo?: Entry[] };
const entries = (): Entry[] => (g.__marvenReplaceUndo ??= []);
const bytesOf = (files: { before: Buffer }[]) => files.reduce((n, f) => n + f.before.length, 0);

export const canUndo = (files: { before: Buffer }[]) => bytesOf(files) <= MAX_UNDO_BYTES;

/** Remembers a run and returns the id to undo it with, or null when it's too large. */
export function rememberReplace(root: string, files: ReplacedFile[]): string | null {
  if (files.length === 0 || !canUndo(files)) return null;
  const entry = { id: crypto.randomUUID(), root, files };
  const kept = [...entries(), entry].slice(-MAX_ENTRIES);
  while (bytesOf(kept.flatMap((e) => e.files)) > MAX_UNDO_BYTES) kept.shift();
  g.__marvenReplaceUndo = kept;
  return entry.id;
}

/** Hands over a run's files; it can only be undone once. */
export function takeReplace(root: string, id: string): ReplacedFile[] | null {
  const entry = entries().find((e) => e.id === id && e.root === root);
  if (!entry) return null;
  g.__marvenReplaceUndo = entries().filter((e) => e !== entry);
  return entry.files;
}
