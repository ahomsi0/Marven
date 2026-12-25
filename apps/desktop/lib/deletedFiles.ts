// Files deleted from the file list, held for a while so that Undo can put them
// back. Server-side only. They wait in Marven's own data folder, not in the
// workspace, where Git, search and the agent would still find them.

import { randomUUID } from "crypto";
import fs from "fs/promises";
import os from "os";
import path from "path";

/** Undo is offered for seconds; this only has to outlast a notice held open. */
export const KEEP_DELETED_MS = 60 * 60 * 1000;
const ID_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export interface DeletedItem {
  root: string;
  /** Relative to `root`. */
  path: string;
  deletedAt: number;
}

const holdingDir = () => path.join(process.env.MARVEN_USER_DATA || path.join(os.homedir(), ".marven"), "deleted-files");

/** A rename, or a copy when the two are on different disks. Never half-done at the source. */
async function move(from: string, to: string): Promise<void> {
  try {
    await fs.rename(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
    await fs.cp(from, to, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
    try {
      await fs.rm(from, { recursive: true, force: true });
    } catch (removeError) {
      // Some of it may be gone already: make the source whole again.
      await fs.cp(to, from, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
      throw removeError;
    }
  }
}

/** Takes `abs` out of its folder. Returns the id that brings it back. */
export async function holdDeleted(abs: string, root: string): Promise<string> {
  const id = randomUUID();
  const dir = path.join(holdingDir(), id);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const item: DeletedItem = { root, path: path.relative(root, abs), deletedAt: Date.now() };
  try {
    await fs.writeFile(path.join(dir, "item.json"), JSON.stringify(item));
    await move(abs, path.join(dir, "content"));
  } catch (error) {
    // Never drop what may be the only copy.
    if (await fs.lstat(abs).catch(() => null)) await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  setTimeout(() => void fs.rm(dir, { recursive: true, force: true }).catch(() => {}), KEEP_DELETED_MS).unref?.();
  return id;
}

export async function findDeleted(id: unknown): Promise<DeletedItem | null> {
  if (typeof id !== "string" || !ID_RE.test(id)) return null;
  try {
    return JSON.parse(await fs.readFile(path.join(holdingDir(), id, "item.json"), "utf8")) as DeletedItem;
  } catch {
    return null;
  }
}

/** Puts it back at `abs`, which the caller has checked and found free. */
export async function restoreDeleted(id: string, abs: string): Promise<void> {
  const dir = path.join(holdingDir(), id);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await move(path.join(dir, "content"), abs);
  await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
}

/** Removes what an earlier run of Marven left behind. */
export async function sweepDeleted(now = Date.now()): Promise<void> {
  const ids = await fs.readdir(holdingDir()).catch(() => [] as string[]);
  for (const id of ids) {
    if (!ID_RE.test(id)) continue;
    const item = await findDeleted(id);
    if (item && now - item.deletedAt < KEEP_DELETED_MS) continue;
    await fs.rm(path.join(holdingDir(), id), { recursive: true, force: true }).catch(() => {});
  }
}
