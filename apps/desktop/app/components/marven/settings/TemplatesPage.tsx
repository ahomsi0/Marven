"use client";

import { useState } from "react";
import type { Change } from "@/app/page/useLibrarySettings";
import { useKept } from "@/hooks/useKept";
import { putBack, showUndo } from "@/lib/notices";
import type { PromptTemplate } from "@/types";
import { useT } from "@/lib/i18n";
import { Icon } from "../Icons";
import { IconButton } from "../IconButton";
import { fieldClass, formClass, mainButton, plainButton, quietButton, textareaClass } from "./styles";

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
    <div>
      {templates.length === 0 && (
        <p className="text-ui text-[var(--m-text-muted)]">{tr("settings.templates.empty")}</p>
      )}
      <div className="divide-y divide-[var(--m-border-subtle)]">
        {templates.map((t) => (
          <div key={t.id} className="flex items-center gap-4 py-2">
            <span dir="ltr" className="max-w-[40%] shrink-0 truncate font-mono text-ui text-[var(--m-text)]">/{t.trigger}</span>
            <span className="min-w-0 flex-1 truncate text-ui text-[var(--m-text-muted)]">{t.label ?? t.prompt.slice(0, 60)}</span>
            <IconButton
              icon="trash"
              label={tr("settings.templates.remove", { name: `/${t.trigger}` })}
              onClick={() => {
                const index = templates.findIndex((x) => x.id === t.id);
                onTemplatesChange((latest) => latest.filter((x) => x.id !== t.id));
                showUndo(tr("undo.deleted", { name: `/${t.trigger}` }), () => onTemplatesChange((latest) => putBack(latest, index, t)));
              }}
            />
          </div>
        ))}
      </div>

      {!form ? (
        <button
          type="button"
          onClick={() => setForm(EMPTY_FORM)}
          className={`mt-4 ${quietButton}`}
        >
          <Icon name="plus" />
          {tr("settings.templates.add")}
        </button>
      ) : (
        <div className={`mt-4 ${formClass}`}>
          <div className="flex flex-wrap items-center gap-2">
            <span aria-hidden className="font-mono text-row text-[var(--m-text-muted)]">/</span>
            <input
              value={form.trigger}
              onChange={(e) => setForm({ ...form, trigger: e.target.value.replace(/\s/g, "").toLowerCase() })}
              placeholder={tr("settings.templates.triggerPlaceholder")}
              className={`min-w-[120px] flex-1 ${fieldClass}`}
            />
            <input
              value={form.label}
              onChange={(e) => setForm({ ...form, label: e.target.value })}
              placeholder={tr("settings.shortcuts.labelOptional")}
              className={`min-w-[120px] flex-1 ${fieldClass}`}
            />
          </div>
          <textarea
            value={form.prompt}
            onChange={(e) => setForm({ ...form, prompt: e.target.value })}
            placeholder={tr("settings.templates.promptPlaceholder")}
            rows={3}
            className={textareaClass}
          />
          {templateError && (
            <p role="alert" className="text-ui text-[var(--m-danger)]">{templateError}</p>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                closeForm();
                setTemplateError("");
              }}
              className={plainButton}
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
              className={mainButton}
            >
              {tr("settings.save")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
