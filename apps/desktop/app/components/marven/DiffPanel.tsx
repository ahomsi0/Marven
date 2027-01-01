"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createPatch, diffLines } from "diff";
import i18n, { useT } from "@/lib/i18n";
import { Dropdown } from "./Dropdown";
import { IconButton } from "./IconButton";
import { Icon } from "./Icons";
import { dangerButton, quietButton, smallButton } from "./settings/styles";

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

/** One line of a patch: a light tint behind what was added or removed. `header` lines only name the files. */
export function DiffLine({ line, header = false }: { line: string; header?: boolean }) {
  const sign = header ? "" : line[0];
  const tone = sign === "+" ? "--m-success" : sign === "-" ? "--m-danger" : null;
  if (!tone) {
    return <div className={`px-3 ${header || line.startsWith("@@") ? "text-[var(--m-text-faint)]" : "text-[var(--m-text-muted)]"}`}>{line || "\n"}</div>;
  }
  return (
    <div className="px-3 text-[var(--m-text)]" style={{ background: `color-mix(in srgb, var(${tone}) 10%, transparent)` }}>
      <span style={{ color: `var(${tone})` }}>{sign}</span>{line.slice(1)}
    </div>
  );
}

/** The file names a patch starts with; the panel shows its own. */
const PATCH_HEADER_LINES = 4;

function when(ts: number) {
  const d = new Date(ts);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString(i18n.language, { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleString(i18n.language, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/**
 * The agent's changes, one turn at a time: every file a turn touched as a
 * single diff, with Undo turn for the newest one (repeat to go further back).
 */
export function DiffPanel({ checkpoints, workspaceRoot, onClose }: DiffPanelProps) {
  const { t } = useT();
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
          return { path: f.path, patch: `${"\n".repeat(PATCH_HEADER_LINES)}${i18n.t("panels.diff.tooLarge")}`, added: 0, removed: 0, status: "modified" };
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
        setMessage(data.error ?? i18n.t("panels.diff.undoFailed"));
        return;
      }
      const skipped = data.tooLarge?.length ?? 0;
      setMessage(
        skipped
          ? i18n.t("panels.diff.undidSkipped", { count: data.restored ?? 0, skipped })
          : i18n.t("panels.diff.undid", { count: data.restored ?? 0 }),
      );
      setSelected(null);
      setReload((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }, [turn]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--m-bg)]">
      <header className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-[var(--m-border-subtle)] ps-3 pe-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 text-ui font-medium text-[var(--m-text)]">{t("agent.changes")}</span>
          {turns.length > 0 && (
            <Dropdown
              size="sm"
              value={selected ?? ""}
              onChange={(id) => { setSelected(id); setChangedSince(null); setMessage(null); }}
              aria-label={t("panels.diff.turnLabel")}
              options={turns.map((item, i) => ({
                value: item.id,
                label: [
                  i === 0 ? t("panels.diff.lastTurn") : t("panels.diff.turnAt", { time: when(item.startedAt) }),
                  "·",
                  t("panels.diff.files", { count: item.files.length }),
                  item.running && t("panels.diff.running"),
                ].filter(Boolean).join(" "),
              }))}
            />
          )}
        </div>
        <IconButton icon="x" label={t("panels.diff.back")} onClick={onClose} />
      </header>

      {turn && diffs.length > 0 && (
        <div className="flex shrink-0 items-center justify-between gap-2 px-3 pt-3">
          <span className="text-ui text-[var(--m-text-muted)]">
            {t("panels.diff.filesChanged", { count: diffs.length })}
            <span dir="ltr" className="ms-2 text-[var(--m-success)]">+{totals.added}</span>
            <span dir="ltr" className="ms-1 text-[var(--m-danger)]">−{totals.removed}</span>
          </span>
          {isLatest ? (
            <button
              type="button"
              onClick={() => void undoTurn(false)}
              disabled={busy || turn.running}
              title={turn.running ? t("panels.diff.stillWorking") : t("panels.diff.undoHint")}
              className={smallButton}
            >
              <Icon name="arrow-counter-clockwise" className="h-3.5 w-3.5" />
              {busy ? t("panels.diff.undoing") : t("panels.diff.undo")}
            </button>
          ) : (
            <span className="text-caption text-[var(--m-text-muted)]">{t("panels.diff.undoLaterFirst")}</span>
          )}
        </div>
      )}

      {changedSince && (
        <div role="alert" className="mx-3 mt-3 shrink-0 rounded-xl bg-[var(--m-warn)]/10 p-3 text-ui text-[var(--m-text)]">
          <p className="flex gap-2">
            <Icon name="warning" className="mt-px text-[var(--m-warn)]" />
            {t("panels.diff.changedSince")}
          </p>
          <ul className="my-2 ps-6 font-mono text-caption text-[var(--m-text-muted)]">
            {changedSince.map((p) => <li key={p}><bdi>{relPath(p, workspaceRoot)}</bdi></li>)}
          </ul>
          <div className="flex flex-wrap gap-2 ps-6">
            <button type="button" onClick={() => setChangedSince(null)} className={quietButton}>
              {t("common.cancel")}
            </button>
            <button type="button" onClick={() => void undoTurn(true)} className={dangerButton}>
              {t("panels.diff.undoAnyway")}
            </button>
          </div>
        </div>
      )}
      {message && <p role="status" className="shrink-0 px-3 pt-3 text-ui text-[var(--m-text-muted)]">{message}</p>}

      <div className="flex-1 space-y-3 overflow-y-auto p-3">
        {loading && <p className="text-ui text-[var(--m-text-muted)]">{t("panels.diff.loading")}</p>}
        {!loading && diffs.length === 0 && (
          <p className="text-ui text-[var(--m-text-muted)]">
            {turns.length === 0 ? t("panels.diff.none") : t("panels.diff.noneLeft")}
          </p>
        )}
        {diffs.map((d) => (
          <div key={d.path} className="overflow-hidden rounded-xl border border-[var(--m-border-subtle)]">
            <div className="flex h-9 items-center justify-between gap-2 bg-[var(--m-surface)] ps-3 pe-1">
              <span className="min-w-0 truncate font-mono text-caption text-[var(--m-text)]" title={d.path}>
                <bdi>{relPath(d.path, workspaceRoot)}</bdi>
                {d.status !== "modified" && (
                  <span className="ms-2 font-sans text-caption text-[var(--m-text-faint)]">{d.status === "added" ? t("panels.diff.added") : t("panels.diff.deleted")}</span>
                )}
              </span>
              <span className="flex shrink-0 items-center gap-1 pe-2 has-[button]:pe-0">
                <span dir="ltr" className="text-caption tabular-nums">
                  <span className="text-[var(--m-success)]">+{d.added}</span> <span className="text-[var(--m-danger)]">−{d.removed}</span>
                </span>
                {isLatest && !turn?.running && (
                  <button
                    type="button"
                    onClick={() => void revertFile(d.path)}
                    className="h-7 rounded-md px-2 text-ui text-[var(--m-text-muted)] transition-colors hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)]"
                  >
                    {t("panels.diff.revert")}
                  </button>
                )}
              </span>
            </div>
            <pre dir="ltr" className="overflow-x-auto py-2 font-mono text-ui leading-5">
              {/* As wide as the longest line, so the tints reach its end. */}
              <div className="w-max min-w-full">
                {d.patch.split("\n").slice(PATCH_HEADER_LINES).map((line, i) => <DiffLine key={i} line={line} />)}
              </div>
            </pre>
          </div>
        ))}
      </div>
    </div>
  );
}
