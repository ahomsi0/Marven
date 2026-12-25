"use client";

import { useState } from "react";
import type { CustomShortcut } from "@/types";
import { useT } from "@/lib/i18n";
import { inputClass } from "./styles";

interface EditState {
  index: number;
  label: string;
  trigger: string;
  url: string;
}

interface ShortcutsPageProps {
  items: CustomShortcut[];
  // Stores the new list and saves it (setItems + onSave).
  onItemsChange: (next: CustomShortcut[]) => void;
}

function validateUrl(url: string): string | null {
  const normalized = url.startsWith("http") ? url : `https://${url}`;
  try {
    new URL(normalized);
    return normalized;
  } catch {
    return null;
  }
}

export function ShortcutsPage({ items, onItemsChange: saveItems }: ShortcutsPageProps) {
  const { t: tr } = useT();

  // Add shortcut form state
  const [showAddForm, setShowAddForm] = useState(false);
  const [addLabel, setAddLabel] = useState("");
  const [addTrigger, setAddTrigger] = useState("");
  const [addUrl, setAddUrl] = useState("");
  const [addError, setAddError] = useState("");

  // Edit shortcut state
  const [editState, setEditState] = useState<EditState | null>(null);
  const [editError, setEditError] = useState("");

  function handleAdd() {
    const trigger = addTrigger.trim();
    const url = addUrl.trim();
    const label = addLabel.trim();
    if (!trigger || !url) {
      setAddError(tr("settings.status.triggerUrlRequired"));
      return;
    }
    const normalized = validateUrl(url);
    if (!normalized) {
      setAddError(tr("settings.status.invalidUrl"));
      return;
    }
    setAddError("");
    const newItem: CustomShortcut = { trigger, url: normalized };
    if (label) newItem.label = label;
    const next = [...items, newItem];
    saveItems(next);
    setAddLabel("");
    setAddTrigger("");
    setAddUrl("");
    setShowAddForm(false);
  }

  function handleDelete(index: number) {
    const next = items.filter((_, i) => i !== index);
    saveItems(next);
    if (editState?.index === index) setEditState(null);
  }

  function startEdit(index: number) {
    const item = items[index];
    setEditState({
      index,
      label: item.label ?? "",
      trigger: item.trigger,
      url: item.url,
    });
    setEditError("");
  }

  function handleEditSave() {
    if (!editState) return;
    const trigger = editState.trigger.trim();
    const url = editState.url.trim();
    const label = editState.label.trim();
    if (!trigger || !url) {
      setEditError(tr("settings.status.triggerUrlRequired"));
      return;
    }
    const normalized = validateUrl(url);
    if (!normalized) {
      setEditError(tr("settings.status.invalidUrl"));
      return;
    }
    setEditError("");
    const updated: CustomShortcut = { trigger, url: normalized };
    if (label) updated.label = label;
    const next = items.map((item, i) =>
      i === editState.index ? updated : item
    );
    saveItems(next);
    setEditState(null);
  }

  return (
    <div>
      {!showAddForm ? (
        <button
          type="button"
          onClick={() => setShowAddForm(true)}
          className="mb-4 flex w-full items-center justify-center gap-2 rounded-lg border border-[var(--m-accent)]/30 bg-[var(--m-accent)]/10 px-4 py-2.5 font-mono text-[12px] uppercase tracking-wider text-[var(--m-accent)] transition-all hover:border-[var(--m-accent)]/50 hover:bg-[var(--m-accent)]/15"
        >
          <svg
            className="h-3.5 w-3.5"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.2}
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M12 4.5v15m7.5-7.5h-15"
            />
          </svg>
          {tr("settings.shortcuts.addNew")}
        </button>
      ) : (
        <div className="mb-4 space-y-2.5 rounded-lg border border-[var(--m-border)] bg-[var(--m-surface-2)] p-4">
          <p className="mb-3 font-mono text-[12px] uppercase tracking-[0.2em] text-[var(--m-text-muted)]">
            {tr("settings.shortcuts.newShortcut")}
          </p>
          <input
            type="text"
            value={addLabel}
            onChange={(e) => setAddLabel(e.target.value)}
            placeholder={tr("settings.shortcuts.labelPlaceholder")}
            className={inputClass}
          />
          <input
            type="text"
            value={addTrigger}
            onChange={(e) => setAddTrigger(e.target.value)}
            placeholder={tr("settings.shortcuts.triggerPlaceholder")}
            className={inputClass}
          />
          <input
            type="text"
            value={addUrl}
            onChange={(e) => setAddUrl(e.target.value)}
            placeholder={tr("settings.shortcuts.urlPlaceholder")}
            className={inputClass}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleAdd();
            }}
          />
          {addError && (
            <p className="text-[12px] text-[var(--m-danger)] font-mono">
              {addError}
            </p>
          )}
          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={handleAdd}
              className="flex-1 rounded-lg bg-[var(--m-accent)]/12 border border-[var(--m-accent)]/35 py-2 font-mono text-[12px] tracking-wider text-[var(--m-accent)] uppercase transition-all hover:bg-[var(--m-accent)]/20"
            >
              {tr("settings.shortcuts.add")}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowAddForm(false);
                setAddError("");
                setAddLabel("");
                setAddTrigger("");
                setAddUrl("");
              }}
              className="rounded-lg px-4 py-2 font-mono text-[12px] text-[var(--m-text-faint)] transition-colors hover:text-[var(--m-accent)]"
            >
              {tr("settings.cancel")}
            </button>
          </div>
        </div>
      )}

      {items.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-12 text-center">
          <div className="mb-3 text-[var(--m-text-faint)]">
            <svg
              className="mx-auto h-8 w-8"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M13 10V3L4 14h7v7l9-11h-7z"
              />
            </svg>
          </div>
          <p className="font-mono text-[12px] uppercase tracking-wider text-[var(--m-text-faint)]">
            {tr("settings.shortcuts.empty")}
          </p>
          <p className="mt-1 font-mono text-[12px] text-[var(--m-text-faint)]">
            {tr("settings.shortcuts.emptyHint")}
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {items.map((item, i) => {
            const displayName = item.label || item.trigger;
            const avatarChar = displayName.charAt(0).toUpperCase();

            if (editState?.index === i) {
              return (
                <div
                  key={i}
                  className="space-y-2.5 rounded-lg border border-[var(--m-border)] bg-[var(--m-surface-2)] p-4"
                >
                  <p className="mb-3 font-mono text-[12px] uppercase tracking-[0.2em] text-[var(--m-text-muted)]">
                    {tr("settings.shortcuts.edit")}
                  </p>
                  <input
                    type="text"
                    value={editState.label}
                    onChange={(e) =>
                      setEditState({ ...editState, label: e.target.value })
                    }
                    placeholder={tr("settings.shortcuts.labelOptional")}
                    className={inputClass}
                  />
                  <input
                    type="text"
                    value={editState.trigger}
                    onChange={(e) =>
                      setEditState({
                        ...editState,
                        trigger: e.target.value,
                      })
                    }
                    placeholder={tr("settings.shortcuts.trigger")}
                    className={inputClass}
                  />
                  <input
                    type="text"
                    value={editState.url}
                    onChange={(e) =>
                      setEditState({ ...editState, url: e.target.value })
                    }
                    placeholder={tr("settings.shortcuts.url")}
                    className={inputClass}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleEditSave();
                    }}
                  />
                  {editError && (
                    <p className="text-[12px] text-[var(--m-danger)] font-mono">
                      {editError}
                    </p>
                  )}
                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handleEditSave}
                      className="flex-1 rounded-lg bg-[var(--m-accent)]/12 border border-[var(--m-accent)]/35 py-2 font-mono text-[12px] tracking-wider text-[var(--m-accent)] uppercase transition-all hover:bg-[var(--m-accent)]/20"
                    >
                      {tr("settings.save")}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditState(null);
                        setEditError("");
                      }}
                      className="rounded-lg px-4 py-2 font-mono text-[12px] text-[var(--m-text-faint)] transition-colors hover:text-[var(--m-accent)]"
                    >
                      {tr("settings.cancel")}
                    </button>
                  </div>
                </div>
              );
            }

            return (
              <div
                key={i}
                className="flex items-center gap-3 rounded-lg border border-[var(--m-border-subtle)] bg-[var(--m-surface-2)] px-4 py-3"
              >
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--m-border)] bg-[var(--m-accent)]/10 font-mono text-[12px] font-medium text-[var(--m-accent)]">
                  {avatarChar}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium text-[var(--m-text)] truncate">
                    {displayName}
                  </p>
                  <p className="font-mono text-[12px] text-[var(--m-text-muted)] truncate">
                    {item.trigger}
                  </p>
                  <p className="font-mono text-[12px] text-[var(--m-text-faint)] truncate">
                    {item.url}
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => startEdit(i)}
                    className="rounded-lg p-1.5 text-[var(--m-text-faint)] transition-colors hover:bg-[var(--m-accent-soft)] hover:text-[var(--m-accent)]"
                    aria-label={tr("settings.shortcuts.editAria")}
                  >
                    <svg
                      className="h-3.5 w-3.5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={2}
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931zm0 0L19.5 7.125"
                      />
                    </svg>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(i)}
                    className="rounded-lg p-1.5 text-[var(--m-text-faint)] transition-colors hover:bg-[var(--m-danger)]/10 hover:text-[var(--m-danger)]"
                    aria-label={tr("settings.shortcuts.deleteAria")}
                  >
                    <svg
                      className="h-3.5 w-3.5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={2}
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0"
                      />
                    </svg>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
