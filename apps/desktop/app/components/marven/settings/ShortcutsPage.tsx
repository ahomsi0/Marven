"use client";

import { useState } from "react";
import type { Change } from "@/app/page/useLibrarySettings";
import { useKept } from "@/hooks/useKept";
import { putBack, showUndo } from "@/lib/notices";
import type { CustomShortcut } from "@/types";
import { useT } from "@/lib/i18n";
import { Icon } from "../Icons";
import { IconButton } from "../IconButton";
import { formClass, inputClass, mainButton, plainButton, quietButton } from "./styles";

interface EditState {
  /** The shortcut being edited, as it was. */
  was: CustomShortcut;
  label: string;
  trigger: string;
  url: string;
}

interface ShortcutsPageProps {
  items: CustomShortcut[];
  onItemsChange: (change: Change<CustomShortcut>) => void;
}

const EMPTY_FORM = { label: "", trigger: "", url: "" };
const same = (a: CustomShortcut, b: CustomShortcut) => a.trigger === b.trigger && a.url === b.url && a.label === b.label;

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

  // Null while the form is closed. Both forms are kept when Settings closes.
  const [form, setForm, closeForm] = useKept<typeof EMPTY_FORM | null>("settings:new-shortcut", null);
  const [addError, setAddError] = useState("");

  // Edit shortcut state
  const [editState, setEditState] = useKept<EditState | null>("settings:edit-shortcut", null);
  const editing = editState ? items.findIndex((item) => same(item, editState.was)) : -1;
  const [editError, setEditError] = useState("");

  function handleAdd() {
    if (!form) return;
    const trigger = form.trigger.trim();
    const url = form.url.trim();
    const label = form.label.trim();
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
    saveItems((latest) => [...latest, newItem]);
    closeForm();
  }

  function handleDelete(index: number) {
    const item = items[index];
    saveItems(items.filter((_, i) => i !== index));
    showUndo(tr("undo.deleted", { name: item.label || item.trigger }), () => saveItems((latest) => putBack(latest, index, item)));
  }

  function startEdit(index: number) {
    const item = items[index];
    setEditState({
      was: item,
      label: item.label ?? "",
      trigger: item.trigger,
      url: item.url,
    });
    setEditError("");
  }

  function handleEditSave() {
    if (!editState || editing === -1) return;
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
      i === editing ? updated : item
    );
    saveItems(next);
    setEditState(null);
  }

  return (
    <div>
      {!form ? (
        <button
          type="button"
          onClick={() => setForm(EMPTY_FORM)}
          className={`mb-4 ${quietButton}`}
        >
          <Icon name="plus" />
          {tr("settings.shortcuts.addNew")}
        </button>
      ) : (
        <div className={`mb-4 ${formClass}`}>
          <p className="text-row font-medium text-[var(--m-text)]">
            {tr("settings.shortcuts.newShortcut")}
          </p>
          <input
            type="text"
            value={form.label}
            onChange={(e) => setForm({ ...form, label: e.target.value })}
            placeholder={tr("settings.shortcuts.labelPlaceholder")}
            className={inputClass}
          />
          <input
            type="text"
            value={form.trigger}
            onChange={(e) => setForm({ ...form, trigger: e.target.value })}
            placeholder={tr("settings.shortcuts.triggerPlaceholder")}
            className={inputClass}
          />
          <input
            type="text"
            value={form.url}
            onChange={(e) => setForm({ ...form, url: e.target.value })}
            placeholder={tr("settings.shortcuts.urlPlaceholder")}
            className={inputClass}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleAdd();
            }}
          />
          {addError && (
            <p role="alert" className="text-ui text-[var(--m-danger)]">{addError}</p>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                closeForm();
                setAddError("");
              }}
              className={plainButton}
            >
              {tr("settings.cancel")}
            </button>
            <button type="button" onClick={handleAdd} className={mainButton}>
              {tr("settings.shortcuts.add")}
            </button>
          </div>
        </div>
      )}

      {items.length === 0 ? (
        <div className="flex flex-col items-center py-12 text-center">
          <Icon name="lightning" className="mb-3 h-7 w-7 text-[var(--m-text-faint)]" />
          <p className="text-row font-medium text-[var(--m-text)]">{tr("settings.shortcuts.empty")}</p>
          <p className="mt-0.5 text-ui text-[var(--m-text-muted)]">{tr("settings.shortcuts.emptyHint")}</p>
        </div>
      ) : (
        <div className="divide-y divide-[var(--m-border-subtle)]">
          {items.map((item, i) => {
            const displayName = item.label || item.trigger;
            const avatarChar = displayName.charAt(0).toUpperCase();

            if (editState && editing === i) {
              return (
                <div key={i} className="py-3">
                  <div className={formClass}>
                    <p className="text-row font-medium text-[var(--m-text)]">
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
                      <p role="alert" className="text-ui text-[var(--m-danger)]">{editError}</p>
                    )}
                    <div className="flex justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEditState(null);
                          setEditError("");
                        }}
                        className={plainButton}
                      >
                        {tr("settings.cancel")}
                      </button>
                      <button type="button" onClick={handleEditSave} className={mainButton}>
                        {tr("settings.save")}
                      </button>
                    </div>
                  </div>
                </div>
              );
            }

            return (
              <div key={i} className="flex items-center gap-3 py-2.5">
                <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--m-surface-2)] text-ui font-medium text-[var(--m-text)]">
                  {avatarChar}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-row text-[var(--m-text)]">{displayName}</p>
                  {item.label && <p className="truncate text-ui text-[var(--m-text-muted)]">{item.trigger}</p>}
                  <p dir="ltr" className="truncate text-caption text-[var(--m-text-muted)] rtl:text-end">{item.url}</p>
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  <IconButton icon="pencil-simple" label={tr("settings.shortcuts.editAria")} onClick={() => startEdit(i)} />
                  <IconButton icon="trash" label={tr("settings.shortcuts.deleteAria")} onClick={() => handleDelete(i)} />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
