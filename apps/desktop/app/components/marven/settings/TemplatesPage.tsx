"use client";

import { useState } from "react";
import type { Change } from "@/app/page/useLibrarySettings";
import { useKept } from "@/hooks/useKept";
import { putBack, showUndo } from "@/lib/notices";
import type { PromptTemplate } from "@/types";
import { useT } from "@/lib/i18n";

interface TemplatesPageProps {
  templates: PromptTemplate[];
  onTemplatesChange: (change: Change<PromptTemplate>) => void;
}

const EMPTY_FORM = { trigger: "", label: "", prompt: "" };

export function TemplatesPage({ templates, onTemplatesChange }: TemplatesPageProps) {
  const { t: tr } = useT();
  // Null while the form is closed. Kept when Settings closes.
  const [form, setForm, closeForm] = useKept<typeof EMPTY_FORM | null>("settings:new-template", null);
  const [templateError, setTemplateError] = useState("");

  return (
    <div className="space-y-2">
      {templates.length === 0 && (
        <p className="px-1 text-[12px] text-[var(--m-text-faint)]">
          {tr("settings.templates.empty")}
        </p>
      )}
      {templates.map((t) => (
        <div
          key={t.id}
          className="flex items-start gap-2 rounded-md border border-[var(--m-border-subtle)] bg-[var(--m-bg)] px-3 py-2"
        >
          <span className="font-mono text-[12px] text-[var(--m-accent)] min-w-[80px]">
            /{t.trigger}
          </span>
          <span className="flex-1 text-[12px] text-[var(--m-text-muted)] truncate">
            {t.label ?? t.prompt.slice(0, 60)}
          </span>
          <button
            type="button"
            onClick={() => {
              const index = templates.findIndex((x) => x.id === t.id);
              onTemplatesChange((latest) => latest.filter((x) => x.id !== t.id));
              showUndo(tr("undo.deleted", { name: `/${t.trigger}` }), () => onTemplatesChange((latest) => putBack(latest, index, t)));
            }}
            aria-label={tr("settings.templates.remove", { name: `/${t.trigger}` })}
            className="text-[var(--m-text-faint)] hover:text-[var(--m-danger)] text-[12px] shrink-0"
          >
            ×
          </button>
        </div>
      ))}

      {!form ? (
        <button
          type="button"
          onClick={() => setForm(EMPTY_FORM)}
          className="mt-2 w-full rounded-md border border-dashed border-[var(--m-border)] py-2 text-[12px] text-[var(--m-text-faint)] hover:border-[var(--m-text-faint)] hover:text-[var(--m-text-muted)]"
        >
          {tr("settings.templates.add")}
        </button>
      ) : (
        <div className="mt-2 rounded-md border border-[var(--m-border)] bg-[var(--m-bg)] p-3 space-y-2">
          <div className="flex gap-2">
            <div className="flex items-center rounded border border-[var(--m-border)] bg-[var(--m-surface)] px-2 text-[12px] text-[var(--m-text-faint)]">
              /
            </div>
            <input
              value={form.trigger}
              onChange={(e) => setForm({ ...form, trigger: e.target.value.replace(/\s/g, "").toLowerCase() })}
              placeholder={tr("settings.templates.triggerPlaceholder")}
              className="flex-1 rounded border border-[var(--m-border)] bg-[var(--m-surface)] px-2 py-1.5 text-[12px] text-[var(--m-text)] outline-none focus:border-[var(--m-text-faint)]"
            />
            <input
              value={form.label}
              onChange={(e) => setForm({ ...form, label: e.target.value })}
              placeholder={tr("settings.shortcuts.labelOptional")}
              className="flex-1 rounded border border-[var(--m-border)] bg-[var(--m-surface)] px-2 py-1.5 text-[12px] text-[var(--m-text)] outline-none focus:border-[var(--m-text-faint)]"
            />
          </div>
          <textarea
            value={form.prompt}
            onChange={(e) => setForm({ ...form, prompt: e.target.value })}
            placeholder={tr("settings.templates.promptPlaceholder")}
            rows={3}
            className="w-full resize-none rounded border border-[var(--m-border)] bg-[var(--m-surface)] px-2 py-1.5 text-[12px] text-[var(--m-text)] outline-none focus:border-[var(--m-text-faint)]"
          />
          {templateError && (
            <p className="text-[12px] text-[var(--m-danger)]">{templateError}</p>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                closeForm();
                setTemplateError("");
              }}
              className="text-[12px] text-[var(--m-text-faint)] hover:text-[var(--m-text-muted)] px-3 py-1"
            >
              {tr("settings.cancel")}
            </button>
            <button
              type="button"
              onClick={() => {
                if (!form.trigger.trim()) {
                  setTemplateError(tr("settings.templates.triggerRequired"));
                  return;
                }
                if (!form.prompt.trim()) {
                  setTemplateError(tr("settings.templates.promptRequired"));
                  return;
                }
                if (
                  templates.some((t) => t.trigger === form.trigger.trim())
                ) {
                  setTemplateError(tr("settings.templates.triggerExists"));
                  return;
                }
                const updated = [
                  ...templates,
                  {
                    id: `${Date.now()}-${Math.random()
                      .toString(36)
                      .slice(2)}`,
                    trigger: form.trigger.trim(),
                    label: form.label.trim() || undefined,
                    prompt: form.prompt.trim(),
                  },
                ];
                onTemplatesChange(updated);
                closeForm();
                setTemplateError("");
              }}
              className="rounded border border-[var(--m-accent)]/30 bg-[var(--m-accent)]/10 px-3 py-1 text-[12px] text-[var(--m-accent)] hover:bg-[var(--m-accent)]/20"
            >
              {tr("settings.save")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
