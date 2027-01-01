"use client";

// Markdown tab renderer. Either pure-edit (CodeEditor on the full width) or
// split view: editor on the left, react-markdown preview on the right. The
// toggle button in the top-right of the tab content area flips between them.

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useT } from "@/lib/i18n";
import { CodeBlock } from "./CodeBlock";
import { Icon } from "./Icons";
import { CodeEditor, type CodeEditorActions } from "@/app/components/marven/CodeEditor";

const PREVIEW_COMPONENTS = { pre: CodeBlock };

interface MarkdownViewProps {
  value: string;
  onChange: (next: string) => void;
  onSave: () => void;
  theme: import("@/lib/theme").Theme;
  preview: boolean;
  onTogglePreview: () => void;
  onReady: (actions: CodeEditorActions) => void;
}

export function MarkdownView({
  value,
  onChange,
  onSave,
  theme,
  preview,
  onTogglePreview,
  onReady,
}: MarkdownViewProps) {
  const { t } = useT();
  return (
    <div className="flex h-full w-full flex-col">
      {/* Mode toggle strip */}
      <div className="flex shrink-0 items-center justify-end gap-1 border-b border-[var(--m-border-subtle)] ps-3 pe-1">
        <span className="me-auto text-caption text-[var(--m-text-faint)]">
          Markdown
        </span>
        <button
          type="button"
          onClick={onTogglePreview}
          aria-pressed={preview}
          className="flex h-7 items-center gap-1.5 rounded-md px-2 text-ui text-[var(--m-text-muted)] transition-colors hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)] aria-pressed:text-[var(--m-text)]"
          title={t("panels.markdown.toggle")}
        >
          <Icon name={preview ? "eye" : "eye-slash"} className="h-3.5 w-3.5" />
          {preview ? t("panels.markdown.previewOn") : t("panels.markdown.previewOff")}
        </button>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* Editor */}
        <div className={preview ? "min-w-0 flex-1 border-e border-[var(--m-border-subtle)]" : "min-w-0 flex-1"}>
          <CodeEditor
            value={value}
            onChange={onChange}
            language="markdown"
            theme={theme}
            onSave={onSave}
            onReady={onReady}
          />
        </div>

        {/* Preview */}
        {preview && (
          <div className="min-w-0 flex-1 overflow-auto bg-[var(--m-bg)] px-6 py-5">
            <article className="prose text-body">
              <ReactMarkdown remarkPlugins={[remarkGfm]} components={PREVIEW_COMPONENTS}>{value || `*${t("panels.markdown.empty")}*`}</ReactMarkdown>
            </article>
          </div>
        )}
      </div>
    </div>
  );
}
