"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useKept } from "@/hooks/useKept";
import { useT } from "@/lib/i18n";
import {
  addMemoryEntry,
  editMemoryEntry,
  fetchMemoryEntries,
  forgetWithUndo,
  type MemoryEntriesByScope,
} from "@/lib/memoryApi";
import { MEMORY_CHANGED_EVENT, MEMORY_SAVED_EVENT } from "@/lib/memoryEvents";
import { Dropdown } from "./Dropdown";
import { IconButton } from "./IconButton";
import {
  memoryExportFileName,
  memoryExportMarkdown,
  relativeMemoryDate,
  type MemoryViewEntry,
} from "@/lib/memoryView";
import { dangerButton, groupTitle, hintClass, inputClass, mainButton, plainButton, quietButton, rowsClass, textareaClass } from "./settings/styles";

type ManagedScope = "global" | "project";

function folderName(root: string): string {
  return root.split(/[\\/]/).filter(Boolean).pop() ?? root;
}

// Projects opened in agent mode, newest first (kept by app/page.tsx).
function recentWorkspaces(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem("marven-recent-workspaces") ?? "[]");
    return Array.isArray(list) ? list.filter((p): p is string => typeof p === "string" && p.length > 0) : [];
  } catch {
    return [];
  }
}

/**
 * Settings → Memory: view, add, edit, delete, export and clear what Marven
 * remembers — globally, and for one project: the open one unless another
 * recent one is picked.
 */
export function MemoryManager({ workspaceRoot: openRoot }: { workspaceRoot: string | null }) {
  const { t: tr } = useT();
  const recents = useMemo(() => [...new Set([...(openRoot ? [openRoot] : []), ...recentWorkspaces()])], [openRoot]);
  // Undefined until something is picked: the open project, if there is one.
  const [pickedRoot, setPickedRoot] = useState<string | null>();
  const workspaceRoot = pickedRoot === undefined ? openRoot : pickedRoot;
  const [entries, setEntries] = useState<MemoryEntriesByScope | null>(null);
  const [loadError, setLoadError] = useState(false);

  const reload = useCallback(async () => {
    try {
      setEntries(await fetchMemoryEntries({ workspaceRoot }));
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, [workspaceRoot]);

  useEffect(() => {
    void reload();
    const onChange = () => void reload();
    window.addEventListener(MEMORY_CHANGED_EVENT, onChange);
    window.addEventListener(MEMORY_SAVED_EVENT, onChange);
    return () => {
      window.removeEventListener(MEMORY_CHANGED_EVENT, onChange);
      window.removeEventListener(MEMORY_SAVED_EVENT, onChange);
    };
  }, [reload]);

  if (loadError && !entries) {
    return <p className="text-ui text-[var(--m-danger)]">{tr("settings.memory.loadFailed")}</p>;
  }
  if (!entries) {
    return <p className="text-ui text-[var(--m-text-muted)]">{tr("settings.memory.loading")}</p>;
  }

  return (
    <div className="space-y-8">
      <MemorySection
        scope="global"
        title={tr("settings.memory.global")}
        hint={tr("settings.memory.globalHint")}
        entries={entries.global}
        workspaceRoot={workspaceRoot}
        onChanged={reload}
      />
      {recents.length > (openRoot ? 1 : 0) && (
        <div className="flex items-center gap-3 text-row text-[var(--m-text)]">
          <span id="memory-project-picker-label" className="shrink-0">{tr("settings.memory.pickProject")}</span>
          <Dropdown
            size="sm"
            aria-labelledby="memory-project-picker-label"
            value={workspaceRoot ?? ""}
            onChange={(root) => setPickedRoot(root || null)}
            options={[
              { value: "", label: tr("settings.memory.globalOnly") },
              ...recents.map((root) => ({ value: root, label: folderName(root), title: root })),
            ]}
            className="flex-1"
          />
        </div>
      )}
      {workspaceRoot ? (
        <MemorySection
          key={workspaceRoot}
          scope="project"
          title={tr("settings.memory.project")}
          hint={tr("settings.memory.projectHint", { name: folderName(workspaceRoot) })}
          entries={entries.project}
          workspaceRoot={workspaceRoot}
          onChanged={reload}
        />
      ) : recents.length === 0 ? (
        <p className="text-ui text-[var(--m-text-muted)]">{tr("settings.memory.noProject")}</p>
      ) : null}
    </div>
  );
}

function MemorySection({
  scope,
  title,
  hint,
  entries,
  workspaceRoot,
  onChanged,
}: {
  scope: ManagedScope;
  title: string;
  hint: string;
  entries: MemoryViewEntry[];
  workspaceRoot: string | null;
  onChanged: () => Promise<void>;
}) {
  const { t: tr, i18n } = useT();
  const ctx = { workspaceRoot };
  // Both kept when Settings closes.
  const [draft, setDraft] = useKept(`memory:new:${scope}:${scope === "project" ? workspaceRoot : ""}`, "");
  const [edit, setEdit] = useKept<{ id: string; text: string } | null>(`memory:edit:${scope}:${scope === "project" ? workspaceRoot : ""}`, null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const now = new Date();

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(false);
    try {
      await action();
      await onChanged();
      return true;
    } catch {
      setError(true);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function add() {
    const text = draft.trim();
    if (!text || busy) return;
    if (await run(() => addMemoryEntry(scope, text, ctx))) setDraft("");
  }

  async function saveEdit(id: string) {
    const text = edit?.text.trim();
    if (!text || busy) return;
    if (await run(() => editMemoryEntry(scope, id, text, ctx))) setEdit(null);
  }

  function exportSection() {
    const heading = tr("settings.memory.exportHeading", { scope: title });
    const blob = new Blob([memoryExportMarkdown(heading, entries)], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = memoryExportFileName(scope, new Date());
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className={groupTitle}>{title}</h3>
          <p className={hintClass}>{hint}</p>
        </div>
        <div className="flex shrink-0 gap-2">
          <button type="button" onClick={exportSection} disabled={entries.length === 0} className={quietButton}>
            {tr("settings.memory.export")}
          </button>
          <button
            type="button"
            onClick={() => setConfirmClear(true)}
            disabled={entries.length === 0 || busy}
            className={quietButton}
          >
            {tr("settings.memory.clearAll")}
          </button>
        </div>
      </div>

      {confirmClear && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--m-danger)]/10 py-2 pe-2 ps-3.5">
          <span className="text-ui text-[var(--m-text)]">{tr("settings.memory.confirmClear")}</span>
          <div className="flex gap-2">
            <button type="button" onClick={() => setConfirmClear(false)} className={plainButton}>
              {tr("settings.cancel")}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                if (await run(() => forgetWithUndo([scope], null, ctx))) setConfirmClear(false);
              }}
              className={dangerButton}
            >
              {tr("settings.memory.confirmClearYes")}
            </button>
          </div>
        </div>
      )}

      {entries.length === 0 ? (
        <p className="mt-4 text-ui text-[var(--m-text-muted)]">{tr("settings.memory.empty")}</p>
      ) : (
        <ul className={`mt-4 ${rowsClass}`}>
          {entries.map((entry) => {
            const date = relativeMemoryDate(entry.timestamp, now, i18n.language, tr("settings.memory.justNow"));
            return (
              <li key={entry.id}>
                {edit?.id === entry.id ? (
                  <div className="space-y-2">
                    <textarea
                      autoFocus
                      dir="auto"
                      value={edit.text}
                      onChange={(e) => setEdit({ id: entry.id, text: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void saveEdit(entry.id);
                        if (e.key === "Escape") {
                          e.stopPropagation();
                          setEdit(null);
                        }
                      }}
                      rows={2}
                      aria-label={tr("settings.memory.edit")}
                      className={textareaClass}
                    />
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => setEdit(null)} className={plainButton}>
                        {tr("settings.cancel")}
                      </button>
                      <button
                        type="button"
                        onClick={() => void saveEdit(entry.id)}
                        disabled={busy || !edit.text.trim()}
                        className={mainButton}
                      >
                        {tr("settings.save")}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p dir="auto" className="whitespace-pre-wrap break-words text-start text-row text-[var(--m-text)]">
                        {entry.text}
                      </p>
                      {date && (
                        <p className="mt-0.5 text-caption text-[var(--m-text-faint)]" title={entry.timestamp ?? undefined}>
                          {date}
                        </p>
                      )}
                    </div>
                    <div className="-my-1 flex shrink-0 gap-0.5">
                      <IconButton
                        icon="pencil-simple"
                        label={tr("settings.memory.edit")}
                        onClick={() => setEdit({ id: entry.id, text: entry.text })}
                      />
                      <IconButton
                        icon="trash"
                        label={tr("settings.memory.delete")}
                        disabled={busy}
                        onClick={() => void run(() => forgetWithUndo([scope], entry.id, ctx))}
                      />
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <form
        className="mt-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <input
          type="text"
          dir="auto"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={tr("settings.memory.addPlaceholder")}
          aria-label={tr("settings.memory.addPlaceholder")}
          maxLength={4000}
          className={`min-w-0 ${inputClass}`}
        />
        <button type="submit" disabled={busy || !draft.trim()} className={quietButton}>
          {tr("settings.memory.add")}
        </button>
      </form>

      {error && <p className="mt-2 text-ui text-[var(--m-danger)]">{tr("settings.memory.saveFailed")}</p>}
    </section>
  );
}
