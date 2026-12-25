/** Registers a folder with the server and makes it the active one; null closes it. */
export async function announceFolder(root: string | null): Promise<{ ok: boolean; root: string | null }> {
  try {
    const res = await fetch("/api/workspace/files", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ root }),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, root: typeof data?.root === "string" ? data.root : root };
  } catch {
    return { ok: false, root };
  }
}

/** Starts indexing `root` in the background; /api/index/status tells how it goes. */
export async function startIndexing(root: string, stillWanted: () => boolean = () => true): Promise<boolean> {
  const run = () =>
    fetch("/api/index/run-full", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceRoot: root, stream: false }),
    });
  let res = await run();
  // On startup this can run before the restored folder is re-announced.
  if (res.status === 403 && stillWanted()) {
    await announceFolder(root);
    if (stillWanted()) res = await run();
  }
  return res.ok;
}
