import type { EditorTab } from "@/types";

/** One open file's text in the editor, keyed by its path relative to `root`. */
export type FileBuffer = {
  content: string;
  dirty: boolean;
  loading: boolean;
  error?: string;
  /** The folder the file was opened from. Saves go here, whatever folder is open by then. */
  root?: string | null;
  /** The version on disk that `content` started from (see lib/fileVersion.ts). */
  version?: string;
  /** False for images, PDFs and other files that saving as text would destroy. */
  editable?: boolean;
};

/** Never matches a real version, so saving over an existing file asks first. */
export const UNKNOWN_VERSION = "unknown";

const trimSlashes = (root: string) => root.replace(/[\\/]+$/, "");

export function sameRoot(a: string | null | undefined, b: string | null | undefined): boolean {
  return trimSlashes(a ?? "") === trimSlashes(b ?? "") && !a === !b;
}

/** The path as tabs and buffers use it: relative to `root` when it's inside it. */
export function toRelativePath(p: string, root: string | null): string {
  const base = root === null ? null : trimSlashes(root);
  // The separator matters: /work/app-old isn't inside /work/app.
  const inside = base !== null && p.startsWith(base) && /^[\\/]/.test(p.slice(base.length));
  return (inside ? p.slice(base.length).replace(/^[\\/]+/, "") : p).replace(/^(?:\.[\\/]+)+/, "");
}

/** Restored tabs without a buffer get one that is waiting to be read from disk. */
export function withLoadingBuffers(
  tabs: EditorTab[],
  buffers: ReadonlyMap<string, FileBuffer>,
  root: string | null,
): Map<string, FileBuffer> {
  const next = new Map(buffers);
  for (const tab of tabs) {
    if (tab.kind === "file" && !next.has(tab.path)) {
      next.set(tab.path, { content: "", dirty: false, loading: true, root });
    }
  }
  return next;
}
