"use client";

import { useState } from "react";
import type { PromptTemplate } from "@/types";
import { useT } from "@/lib/i18n";

interface TemplatesPageProps {
  templates: PromptTemplate[];
  // Stores the new list and saves it (setTemplates + onSaveTemplates).
  onTemplatesChange: (templates: PromptTemplate[]) => void;
}

export function TemplatesPage({ templates, onTemplatesChange }: TemplatesPageProps) {
  const { t: tr } = useT();
  const [showAddTemplate, setShowAddTemplate] = useState(false);
  const [newTrigger, setNewTrigger] = useState("");
  const [newTemplateLabel, setNewTemplateLabel] = useState("");
  const [newPrompt, setNewPrompt] = useState("");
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
              const updated = templates.filter((x) => x.id !== t.id);
              onTemplatesChange(updated);
            }}
            className="text-[var(--m-text-faint)] hover:text-[var(--m-danger)] text-[12px] shrink-0"
          >
            ×
          </button>
        </div>
      ))}

      {!showAddTemplate ? (
        <button
          type="button"
          onClick={() => setShowAddTemplate(true)}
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
              value={newTrigger}
              onChange={(e) =>
                setNewTrigger(
                  e.target.value.replace(/\s/g, "").toLowerCase()
                )
              }
              placeholder={tr("settings.templates.triggerPlaceholder")}
              className="flex-1 rounded border border-[var(--m-border)] bg-[var(--m-surface)] px-2 py-1.5 text-[12px] text-[var(--m-text)] outline-none focus:border-[var(--m-text-faint)]"
            />
            <input
              value={newTemplateLabel}
              onChange={(e) => setNewTemplateLabel(e.target.value)}
              placeholder={tr("settings.shortcuts.labelOptional")}
              className="flex-1 rounded border border-[var(--m-border)] bg-[var(--m-surface)] px-2 py-1.5 text-[12px] text-[var(--m-text)] outline-none focus:border-[var(--m-text-faint)]"
            />
          </div>
          <textarea
            value={newPrompt}
            onChange={(e) => setNewPrompt(e.target.value)}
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
                setShowAddTemplate(false);
                setNewTrigger("");
                setNewTemplateLabel("");
                setNewPrompt("");
                setTemplateError("");
              }}
              className="text-[12px] text-[var(--m-text-faint)] hover:text-[var(--m-text-muted)] px-3 py-1"
            >
              {tr("settings.cancel")}
            </button>
            <button
              type="button"
              onClick={() => {
                if (!newTrigger.trim()) {
                  setTemplateError(tr("settings.templates.triggerRequired"));
                  return;
                }
                if (!newPrompt.trim()) {
                  setTemplateError(tr("settings.templates.promptRequired"));
                  return;
                }
                if (
                  templates.some((t) => t.trigger === newTrigger.trim())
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
                    trigger: newTrigger.trim(),
                    label: newTemplateLabel.trim() || undefined,
                    prompt: newPrompt.trim(),
                  },
                ];
                onTemplatesChange(updated);
                setShowAddTemplate(false);
                setNewTrigger("");
                setNewTemplateLabel("");
                setNewPrompt("");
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
