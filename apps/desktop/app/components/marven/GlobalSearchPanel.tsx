"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import i18n, { useT } from "@/lib/i18n";
import { AlertDialog, DialogFileList } from "./AlertDialog";
import { IconButton } from "./IconButton";
import { Icon } from "./Icons";
import { quietButton } from "./settings/styles";

// Shape mirrors /api/workspace/search response.
interface SearchMatch {
  line: number;
  text: string;
  col: number;
}
interface FileResult {
  path: string;
  matches: SearchMatch[];
}
interface SearchResponse {
  results: FileResult[];
  totalMatches: number;
  truncated: boolean;
}
interface SearchError {
  error: string;
}

/** Mirrors /api/workspace/search-replace. */
interface ReplaceOutcome {
  replacedCount: number;
  filesModified: string[];
  skipped: string[];
  undoId?: string | null;
  undoable?: boolean;
}
/** The search a replace was asked for, held while the user confirms it. */
interface PendingReplace extends ReplaceOutcome {
  request: { query: string; replacement: string; caseSensitive: boolean; regex: boolean; workspaceRoot: string | null };
}

interface GlobalSearchPanelProps {
  workspaceRoot: string | null;
  /** Called when the panel should close (Escape, ✕ button, or shortcut toggle). */
  onClose: () => void;
  /** Called when the user clicks a match line. The parent opens the file and
   * jumps the editor to `line` (1-based). `col` is 1-based. */
  onSelectMatch: (path: string, line: number, col: number) => void;
}

// Render a line's text with the query highlighted. Case-aware so highlights
// only appear where grep actually matched. For regex queries we skip the
// highlight (regex matching client-side is tricky and we'd risk mismatching
// what grep found server-side).
function HighlightedLine({
  text,
  query,
  caseSensitive,
  regex,
}: {
  text: string;
  query: string;
  caseSensitive: boolean;
  regex: boolean;
}) {
  if (!query || regex) {
    return <span dir="ltr" className="truncate font-mono text-caption leading-5 text-[var(--m-text)]">{text}</span>;
  }
  const hay = caseSensitive ? text : text.toLowerCase();
  const needle = caseSensitive ? query : query.toLowerCase();
  const parts: Array<{ text: string; match: boolean }> = [];
  let i = 0;
  // Cap iterations as a safety net against pathological inputs.
  let iter = 0;
  while (i <= hay.length && iter < 50) {
    iter += 1;
    const idx = hay.indexOf(needle, i);
    if (idx === -1) {
      if (i < text.length) parts.push({ text: text.slice(i), match: false });
      break;
    }
    if (idx > i) parts.push({ text: text.slice(i, idx), match: false });
    parts.push({ text: text.slice(idx, idx + needle.length), match: true });
    i = idx + needle.length;
    if (needle.length === 0) break;
  }
  return (
    <span dir="ltr" className="truncate font-mono text-caption leading-5 text-[var(--m-text)]">
      {parts.map((part, idx) =>
        part.match ? (
          <mark key={idx} className="rounded-sm bg-[rgba(var(--m-highlight),0.3)] text-[var(--m-text)]">
            {part.text}
          </mark>
        ) : (
          <span key={idx}>{part.text}</span>
        )
      )}
    </span>
  );
}

// Cap matches shown per file before requiring expansion.
const MATCHES_PER_FILE_PREVIEW = 5;

export function GlobalSearchPanel({ workspaceRoot, onClose, onSelectMatch }: GlobalSearchPanelProps) {
  const [query, setQuery] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [regex, setRegex] = useState(false);
  const [results, setResults] = useState<FileResult[]>([]);
  const [totalMatches, setTotalMatches] = useState(0);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [expandedAll, setExpandedAll] = useState<Set<string>>(new Set());

  const [replaceExpanded, setReplaceExpanded] = useState(false);
  const [replaceQuery, setReplaceQuery] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [replaceResult, setReplaceResult] = useState<{ text: string; failed?: boolean; undoId?: string | null } | null>(null);
  const [pendingReplace, setPendingReplace] = useState<PendingReplace | null>(null);
  // Bumped after files were changed, to search again.
  const [searchRun, setSearchRun] = useState(0);
  const { t } = useT();
  const replaceInputRef = useRef<HTMLInputElement>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Auto-focus on mount so the user can start typing immediately.
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  // Debounced fetch — 300ms after the last keystroke, run the search.
  useEffect(() => {
    // Tear down any in-flight request when inputs change.
    abortRef.current?.abort();

    if (query.trim().length < 2) {
      setResults([]);
      setTotalMatches(0);
      setTruncated(false);
      setError(null);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(null);

    const timer = setTimeout(() => {
      fetch("/api/workspace/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query, caseSensitive, regex, workspaceRoot }),
        signal: controller.signal,
      })
        .then(async (r) => {
          const data = (await r.json().catch(() => ({}))) as SearchResponse | SearchError;
          if (!r.ok) {
            const msg = (data as SearchError).error ?? i18n.t("panels.search.failedStatus", { status: r.status });
            throw new Error(msg);
          }
          return data as SearchResponse;
        })
        .then((data) => {
          if (controller.signal.aborted) return;
          setResults(data.results);
          setTotalMatches(data.totalMatches);
          setTruncated(data.truncated);
          setCollapsed(new Set());
          setExpandedAll(new Set());
          setLoading(false);
        })
        .catch((err: unknown) => {
          // AbortError fires when a newer query supersedes this request — that
          // isn't a real error, just a cancellation.
          if (controller.signal.aborted) return;
          if (err instanceof DOMException && err.name === "AbortError") return;
          const msg = err instanceof Error ? err.message : i18n.t("panels.search.failed");
          setError(msg);
          setResults([]);
          setTotalMatches(0);
          setTruncated(false);
          setLoading(false);
        });
    }, 300);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, caseSensitive, regex, workspaceRoot, searchRun]);

  // Escape closes the panel.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function callReplace<T>(body: Record<string, unknown>): Promise<T | null> {
    setReplacing(true);
    setReplaceResult(null);
    try {
      const res = await fetch("/api/workspace/search-replace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? String(res.status));
      return data as T;
    } catch (err) {
      setReplaceResult({ failed: true, text: t("replace.failed", { reason: err instanceof Error ? err.message : String(err) }) });
      return null;
    } finally {
      setReplacing(false);
    }
  }

  const replaceRequest = () => ({ query, replacement: replaceQuery, caseSensitive, regex, workspaceRoot });

  /** Works out what "Replace all" would change, and asks. */
  async function askReplaceAll() {
    const request = replaceRequest();
    const plan = await callReplace<ReplaceOutcome>({ ...request, dryRun: true });
    if (!plan) return;
    if (plan.replacedCount === 0) {
      setReplaceResult({ text: [t("replace.none"), skippedText(plan)].filter(Boolean).join(" ") });
      return;
    }
    setPendingReplace({ ...plan, request });
  }

  const skippedText = (o: ReplaceOutcome) => (o.skipped.length ? t("replace.skipped", { n: o.skipped.length }) : "");

  async function replaceIn(request: PendingReplace["request"], files: string[]) {
    const done = await callReplace<ReplaceOutcome>({ ...request, files });
    if (!done) return;
    setReplaceResult({
      text: [t("replace.done", { n: done.replacedCount, files: done.filesModified.length }), skippedText(done)].filter(Boolean).join(" "),
      undoId: done.undoId,
    });
    setSearchRun((n) => n + 1);
  }

  async function undoReplace(undoId: string) {
    const undone = await callReplace<{ restored: string[]; skipped: string[] }>({ undo: undoId, workspaceRoot });
    if (!undone) return;
    setReplaceResult({
      text: [
        t("replace.undone", { files: undone.restored.length }),
        undone.skipped.length ? t("replace.undoSkipped", { n: undone.skipped.length }) : "",
      ].filter(Boolean).join(" "),
    });
    setSearchRun((n) => n + 1);
  }

  function toggleFile(path: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }

  function showAllMatches(path: string) {
    setExpandedAll((prev) => {
      const next = new Set(prev);
      next.add(path);
      return next;
    });
  }

  const statusText = useMemo(() => {
    if (loading) return t("panels.search.searching");
    if (error) return null;
    if (query.trim().length < 2) {
      return t("panels.search.tooShort");
    }
    if (results.length === 0) return t("panels.search.none");
    return t(truncated ? "panels.search.foundTruncated" : "panels.search.found", {
      matches: t("panels.search.foundMatches", { count: totalMatches }),
      files: t("panels.search.foundFiles", { count: results.length }),
    });
  }, [loading, error, query, results.length, totalMatches, truncated, t]);

  return (
    <div className="flex h-full flex-col bg-[var(--m-bg)]">
      {/* Header — search input + close button */}
      <div className="px-2 pt-2">
        <div className="flex items-center gap-1">
          <div className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md border border-[var(--m-border)] bg-[var(--m-bg)] px-2.5 transition-colors focus-within:border-[var(--m-accent)]">
            <Icon name="magnifying-glass" className="h-3.5 w-3.5 text-[var(--m-text-muted)]" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("panels.search.placeholder")}
              className="min-w-0 flex-1 bg-transparent text-ui text-[var(--m-text)] placeholder:text-[var(--m-text-faint)] focus:outline-none"
              spellCheck={false}
              autoCorrect="off"
              autoCapitalize="off"
            />
          </div>
          <IconButton icon="x" label={t("panels.shared.closeEsc")} onClick={onClose} />
        </div>
        {/* Toggles — case sensitive + regex */}
        <div className="mt-1 flex items-center gap-0.5">
          <IconButton icon="text-aa" label={t("panels.search.caseSensitive")} pressed={caseSensitive} onClick={() => setCaseSensitive((v) => !v)} />
          <button
            type="button"
            onClick={() => setRegex((v) => !v)}
            aria-label={t("panels.search.regex")}
            title={t("panels.search.regex")}
            aria-pressed={regex}
            className="icon-button h-7 w-7 font-mono text-ui"
          >
            .*
          </button>
          <IconButton
            icon={replaceExpanded ? "caret-down" : "caret-right"}
            iconClassName={`h-3 w-3 ${replaceExpanded ? "" : "rtl:-scale-x-100"}`}
            label={replaceExpanded ? t("panels.shared.hideReplace") : t("panels.shared.showReplace")}
            aria-expanded={replaceExpanded}
            onClick={() => {
              setReplaceExpanded((v) => !v);
              if (!replaceExpanded) setTimeout(() => replaceInputRef.current?.focus(), 50);
            }}
          />
        </div>
        {replaceExpanded && (
          <div className="mt-1 flex flex-wrap items-center gap-1">
            <input
              ref={replaceInputRef}
              type="text"
              placeholder={t("panels.search.replaceWith")}
              value={replaceQuery}
              onChange={(e) => { setReplaceQuery(e.target.value); setReplaceResult(null); }}
              className="h-8 min-w-24 flex-1 rounded-md border border-[var(--m-border)] bg-[var(--m-bg)] px-2.5 text-ui text-[var(--m-text)] outline-none transition-colors hover:border-[var(--m-text-faint)] placeholder:text-[var(--m-text-faint)] focus:border-[var(--m-accent)]"
            />
            <button
              type="button"
              disabled={replacing || !query.trim() || results.length === 0}
              onClick={() => void askReplaceAll()}
              className={quietButton}
            >
              {replacing ? "…" : t("panels.search.replaceAll")}
            </button>
          </div>
        )}
      </div>

      {/* Status line */}
      <div className="border-b border-[var(--m-border-subtle)] px-3 py-2 text-caption text-[var(--m-text-muted)]">
        {error ? <span className="text-[var(--m-danger)]">{error}</span> : statusText}
      </div>
      {replaceResult && (
        <p
          role={replaceResult.failed ? "alert" : "status"}
          className={`border-b border-[var(--m-border-subtle)] px-3 py-2 text-ui ${replaceResult.failed ? "text-[var(--m-danger)]" : "text-[var(--m-success)]"}`}
        >
          {replaceResult.text}
          {replaceResult.undoId && (
            <button
              type="button"
              disabled={replacing}
              onClick={() => void undoReplace(replaceResult.undoId!)}
              className="ms-2 font-medium text-[var(--m-link)] hover:underline disabled:opacity-40"
            >
              {t("cleared.undo")}
            </button>
          )}
        </p>
      )}
      {pendingReplace && (
        <AlertDialog
          title={t("replace.title")}
          confirm={{
            label: t("replace.confirm"),
            run: () => {
              setPendingReplace(null);
              void replaceIn(pendingReplace.request, pendingReplace.filesModified);
            },
          }}
          onCancel={() => setPendingReplace(null)}
        >
          <p dir="ltr" className="break-all text-start font-mono text-caption text-[var(--m-text)]">
            {pendingReplace.request.query} → {pendingReplace.request.replacement || t("replace.empty")}
          </p>
          <p className="mt-2">{t("replace.body", { n: pendingReplace.replacedCount, files: pendingReplace.filesModified.length })}</p>
          <DialogFileList paths={pendingReplace.filesModified} />
          {pendingReplace.skipped.length > 0 && <p className="mt-2">{skippedText(pendingReplace)}</p>}
          {pendingReplace.undoable === false && <p className="mt-2">{t("replace.noUndo")}</p>}
        </AlertDialog>
      )}

      {/* Results — scrollable list */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {results.map((file) => {
          const isCollapsed = collapsed.has(file.path);
          const showAll = expandedAll.has(file.path);
          const visibleMatches = showAll
            ? file.matches
            : file.matches.slice(0, MATCHES_PER_FILE_PREVIEW);
          const hiddenCount = file.matches.length - visibleMatches.length;
          return (
            <div key={file.path} className="px-1 pt-1">
              <div className="group flex h-7 w-full items-center gap-1 rounded-md pe-1.5 transition-colors hover:bg-[var(--m-surface-2)]">
                <button
                  type="button"
                  onClick={() => toggleFile(file.path)}
                  aria-expanded={!isCollapsed}
                  className="flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-md ps-1.5 text-start"
                >
                  <Icon name="caret-right" className={`h-3 w-3 text-[var(--m-text-faint)] transition-transform duration-100 ${isCollapsed ? "rtl:-scale-x-100" : "rotate-90"}`} />
                  <span title={file.path} className="flex-1 truncate font-mono text-caption text-[var(--m-text)]">
                    <bdi>{file.path}</bdi>
                  </span>
                </button>
                <span className="shrink-0 text-caption tabular-nums text-[var(--m-text-faint)]">
                  {t("panels.search.matches", { count: file.matches.length })}
                </span>
                {replaceExpanded && (
                  <button
                    type="button"
                    disabled={replacing}
                    onClick={() => void replaceIn(replaceRequest(), [file.path])}
                    className="-me-1.5 h-7 shrink-0 rounded-md px-2 text-ui text-[var(--m-text-muted)] opacity-0 transition hover:bg-[var(--m-surface-3)] hover:text-[var(--m-text)] group-hover:opacity-100 group-focus-within:opacity-100"
                    title={t("panels.search.replaceInFile")}
                  >
                    {t("replace.confirm")}
                  </button>
                )}
              </div>
              {!isCollapsed && (
                <div className="pb-1">
                  {visibleMatches.map((match, idx) => (
                    <button
                      key={`${file.path}:${match.line}:${idx}`}
                      type="button"
                      onClick={() => onSelectMatch(file.path, match.line, match.col)}
                      className="flex h-7 w-full items-center gap-2 rounded-md ps-3 pe-2 text-start transition-colors hover:bg-[var(--m-surface-2)]"
                    >
                      <span className="w-8 shrink-0 text-end font-mono text-caption text-[var(--m-text-faint)] tabular-nums">
                        {match.line}
                      </span>
                      <HighlightedLine
                        text={match.text}
                        query={query}
                        caseSensitive={caseSensitive}
                        regex={regex}
                      />
                    </button>
                  ))}
                  {hiddenCount > 0 && (
                    <button
                      type="button"
                      onClick={() => showAllMatches(file.path)}
                      className="ms-11 h-7 rounded-md px-2 text-ui text-[var(--m-text-muted)] transition-colors hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)]"
                    >
                      {t("panels.search.more", { n: hiddenCount })}
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
