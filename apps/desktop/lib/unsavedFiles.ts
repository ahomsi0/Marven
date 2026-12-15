type Buffer = { dirty: boolean };

/**
 * Paths with edits that haven't been saved to disk, across the open editor and
 * every cached conversation's editor. Buffers can be keyed by several aliases
 * of one file (relative path, absolute path, basename); each key is listed
 * once, sorted for a stable dialog.
 */
export function listUnsavedFiles(bufferMaps: Iterable<ReadonlyMap<string, Buffer>>): string[] {
  const out = new Set<string>();
  for (const map of bufferMaps) {
    for (const [path, buf] of map) {
      if (buf?.dirty) out.add(path);
    }
  }
  return [...out].sort();
}
