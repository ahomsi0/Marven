"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createPatch, diffLines } from "diff";

interface DiffPanelProps {
  /** Paths the current run reported; a change refreshes the panel. */
  checkpoints: string[];
  workspaceRoot?: string | null;
  onClose: () => void;
}

interface TurnFile {
  path: string;
  before: string | null;
  after?: string | null;
}
interface Turn {
  id: string;
  startedAt: number;
  running: boolean;
  files: TurnFile[];
}
interface FileDiff {
  path: string;
  patch: string;
  added: number;
  removed: number;
  status: "added" | "deleted" | "modified";
}

const TOO_LARGE = "<too large to snapshot>";

function lineCounts(before: string, after: string) {
  let added = 0, removed = 0;
  for (const part of diffLines(before, after)) {
    if (part.added) added += part.count ?? 0;
    else if (part.removed) removed += part.count ?? 0;
  }
  return { added, removed };
}

function relPath(p: string, root?: string | null) {
  if (root && p.startsWith(root)) return p.slice(root.length).replace(/^[/\\]/, "");
  return p;
}

function when(ts: number) {
  const d = new Date(ts);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/**
 * The agent's changes, one turn at a time: every file a turn touched as a
 * single diff, with Undo turn for the newest one (repeat to go further back).
 */
export function DiffPanel({ checkpoints, workspaceRoot, onClose }: DiffPanelProps) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [diffs, setDiffs] = useState<FileDiff[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [changedSince, setChangedSince] = useState<string[] | null>(null);
  const [reload, setReload] = useState(0);

  // Load the folder's turns.
  useEffect(() => {
    if (!workspaceRoot) { setTurns([]); return; }
    let cancelled = false;
    fetch(`/api/agent/checkpoints?workspaceRoot=${encodeURIComponent(workspaceRoot)}`)
      .then((r) => r.json())
      .then((data: { turns?: Turn[] }) => {
        if (cancelled) return;
        const list = data.turns ?? [];
        setTurns(list);
        setSelected((prev) => (prev && list.some((t) => t.id === prev) ? prev : list[0]?.id ?? null));
      })
      .catch(() => { if (!cancelled) setTurns([]); });
    return () => { cancelled = true; };
  }, [workspaceRoot, checkpoints, reload]);

  const turn = turns.find((t) => t.id === selected) ?? null;
  const isLatest = !!turn && turns[0]?.id === turn.id;

  // Build the selected turn's diffs. The newest turn is compared with the
  // files as they are now; older turns with how that turn left them.
  useEffect(() => {
    if (!turn) { setDiffs([]); return; }
    let cancelled = false;
    setLoading(true);
    Promise.all(
      turn.files.map(async (f): Promise<FileDiff | null> => {
        let after: string | null;
        if (isLatest || f.after === undefined) {
          const res = await fetch(`/api/files/read?path=${encodeURIComponent(f.path)}`);
          after = ((await res.json()) as { content: string | null }).content;
        } else {
          after = f.after;
        }
        if (f.before === TOO_LARGE || after === TOO_LARGE) {
          return { path: f.path, patch: "(file too large to show)", added: 0, removed: 0, status: "modified" };
        }
        const before = f.before ?? "";
        const now = after ?? "";
        if (f.before === after) return null;
        const name = relPath(f.path, workspaceRoot);
        const { added, removed } = lineCounts(before, now);
        return {
          path: f.path,
          patch: createPatch(name, before, now, "before", "after"),
          added,
          removed,
          status: f.before === null ? "added" : after === null ? "deleted" : "modified",
        };
      }),
    )
      .then((list) => { if (!cancelled) setDiffs(list.filter((d): d is FileDiff => d !== null)); })
      .catch(() => { if (!cancelled) setDiffs([]); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turn?.id, isLatest, turns]);

  const totals = useMemo(
    () => diffs.reduce((s, d) => ({ added: s.added + d.added, removed: s.removed + d.removed }), { added: 0, removed: 0 }),
    [diffs],
  );

  const revertFile = useCallback(async (p: string) => {
    const res = await fetch("/api/agent/checkpoints", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: p, action: "revert" }),
    });
    if (res.ok) setDiffs((prev) => prev.filter((d) => d.path !== p));
  }, []);

  const undoTurn = useCallback(async (force = false) => {
    if (!turn) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/agent/checkpoints", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "undo-turn", turnId: turn.id, force }),
      });
      const data = (await res.json()) as { error?: string; changedSince?: string[]; restored?: number; tooLarge?: string[] };
      if (res.status === 409 && data.changedSince) {
        setChangedSince(data.changedSince);
        return;
      }
      setChangedSince(null);
      if (!res.ok) {
        setMessage(data.error ?? "Couldn't undo this turn.");
        return;
      }
      const skipped = data.tooLarge?.length ?? 0;
      setMessage(
        `Undid ${data.restored ?? 0} file${data.restored === 1 ? "" : "s"}` +
          (skipped ? `; ${skipped} too large to restore.` : "."),
      );
      setSelected(null);
      setReload((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }, [turn]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--m-surface)]">
      <header className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-[var(--m-border)] bg-[var(--m-bg)] ps-3 pe-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-[12px] font-medium text-[var(--m-text)]">Changes</span>
          {turns.length > 0 && (
            <select
              value={selected ?? ""}
              onChange={(e) => { setSelected(e.target.value); setChangedSince(null); setMessage(null); }}
              aria-label="Agent turn"
              className="min-w-0 rounded border border-[var(--m-border)] bg-[var(--m-surface)] px-1.5 py-0.5 text-[12px] text-[var(--m-text-muted)] outline-none"
            >
              {turns.map((t, i) => (
                <option key={t.id} value={t.id}>
                  {i === 0 ? "Last turn" : `Turn at ${when(t.startedAt)}`} · {t.files.length} file{t.files.length === 1 ? "" : "s"}
                  {t.running ? " (running)" : ""}
                </option>
              ))}
            </select>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          title="Back to editor"
          aria-label="Back to editor"
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--m-text-faint)] transition-colors hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)]"
        >
          <svg className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" viewBox="0 0 24 24" aria-hidden>
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      </header>

      {turn && diffs.length > 0 && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--m-border-subtle)] px-3 py-2">
          <span className="text-[12px] text-[var(--m-text-muted)]">
            {diffs.length} file{diffs.length === 1 ? "" : "s"} changed
            <span className="ms-2 text-[var(--m-success)]">+{totals.added}</span>
            <span className="ms-1 text-[var(--m-danger)]">−{totals.removed}</span>
          </span>
          {isLatest ? (
            <button
              type="button"
              onClick={() => void undoTurn(false)}
              disabled={busy || turn.running}
              title={turn.running ? "The agent is still working" : "Put every file back the way it was before this turn"}
              className="rounded-md border border-[var(--m-border)] px-2 py-0.5 text-[12px] text-[var(--m-text)] transition-colors hover:bg-[var(--m-surface-2)] disabled:opacity-40"
            >
              {busy ? "Undoing…" : "Undo turn"}
            </button>
          ) : (
            <span className="text-[12px] text-[var(--m-text-faint)]">Undo the later turns first</span>
          )}
        </div>
      )}

      {changedSince && (
        <div role="alert" className="shrink-0 border-b border-[var(--m-warn)]/40 bg-[var(--m-warn)]/10 px-3 py-2 text-[12px] text-[var(--m-warn)]">
          <p>These files changed after this turn. Undoing will also discard those edits:</p>
          <ul className="my-1 list-disc ps-4 font-mono text-[12px]">
            {changedSince.map((p) => <li key={p}>{relPath(p, workspaceRoot)}</li>)}
          </ul>
          <div className="flex gap-2">
            <button type="button" onClick={() => void undoTurn(true)} className="rounded bg-[var(--m-warn)]/30 px-2 py-0.5 text-[12px] hover:bg-[var(--m-warn)]/40">
              Undo anyway
            </button>
            <button type="button" onClick={() => setChangedSince(null)} className="rounded px-2 py-0.5 text-[12px] hover:bg-[var(--m-surface-2)]">
              Cancel
            </button>
          </div>
        </div>
      )}
      {message && <p role="status" className="shrink-0 px-3 pt-2 text-[12px] text-[var(--m-text-muted)]">{message}</p>}

      <div className="flex-1 space-y-3 overflow-y-auto p-3">
        {loading && <p className="text-[12px] text-[var(--m-text-faint)]">Loading changes…</p>}
        {!loading && diffs.length === 0 && (
          <p className="text-[12px] text-[var(--m-text-faint)]">
            {turns.length === 0 ? "No agent changes to review." : "No changes left in this turn."}
          </p>
        )}
        {diffs.map((d) => (
          <div key={d.path} className="overflow-hidden rounded border border-[var(--m-border)]">
            <div className="flex items-center justify-between gap-2 bg-[var(--m-surface)] px-2 py-1.5">
              <span className="min-w-0 truncate font-mono text-[12px] text-[var(--m-text)]" title={d.path}>
                {relPath(d.path, workspaceRoot)}
                {d.status !== "modified" && (
                  <span className="ms-2 font-sans text-[12px] text-[var(--m-text-faint)]">{d.status === "added" ? "new" : "deleted"}</span>
                )}
              </span>
              <span className="flex shrink-0 items-center gap-2">
                <span className="text-[12px]">
                  <span className="text-[var(--m-success)]">+{d.added}</span> <span className="text-[var(--m-danger)]">−{d.removed}</span>
                </span>
                {isLatest && !turn?.running && (
                  <button
                    type="button"
                    onClick={() => void revertFile(d.path)}
                    className="rounded px-1.5 py-0.5 text-[12px] text-[var(--m-text-muted)] transition-colors hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)]"
                  >
                    Revert
                  </button>
                )}
              </span>
            </div>
            <pre className="overflow-x-auto bg-[var(--m-bg)] px-3 py-2 font-mono text-[12px] leading-relaxed">
              {d.patch.split("\n").slice(4).map((line, i) => {
                const color = line.startsWith("+")
                  ? "text-[var(--m-success)]"
                  : line.startsWith("-")
                  ? "text-[var(--m-danger)]"
                  : line.startsWith("@@")
                  ? "text-[var(--m-cloud)]"
                  : "text-[var(--m-text-faint)]";
                return <div key={i} className={color}>{line}</div>;
              })}
            </pre>
          </div>
        ))}
      </div>
    </div>
  );
}
