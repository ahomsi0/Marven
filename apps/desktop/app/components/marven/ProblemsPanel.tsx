"use client";

import type { EditorProblem } from "@/types";
import { useT } from "@/lib/i18n";
import { Icon } from "./Icons";

interface ProblemsPanelProps {
  problems: EditorProblem[];
  onSelect: (path: string, line: number, column: number) => void;
}

export function ProblemsPanel({ problems, onSelect }: ProblemsPanelProps) {
  const { t } = useT();
  if (problems.length === 0) {
    return (
      <div className="flex h-full items-center justify-center px-4 py-6 text-center text-ui text-[var(--m-text-muted)]">
        {t("panels.editor.noProblems")}
      </div>
    );
  }

  return (
    <div className="marven-scroll h-full min-h-0 overflow-y-auto">
      <ul className="p-1">
        {problems.map((p, i) => (
          <li key={`${p.path}:${p.line}:${p.column}:${i}`}>
            <button
              type="button"
              onClick={() => onSelect(p.path, p.line, p.column)}
              className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-start text-ui transition-colors hover:bg-[var(--m-surface-2)]"
            >
              <Icon
                name={p.severity === "error" ? "x-circle" : p.severity === "warning" ? "warning" : "info"}
                className={`mt-px ${
                  p.severity === "error"
                    ? "text-[var(--m-danger)]"
                    : p.severity === "warning"
                      ? "text-[var(--m-warn)]"
                      : "text-[var(--m-text-muted)]"
                }`}
              />
              <span className="min-w-0 flex-1">
                <span className="block break-words text-[var(--m-text)]">{p.message}</span>
                <span dir="ltr" className="block truncate font-mono text-caption text-[var(--m-text-faint)] rtl:text-right">
                  {p.path}:{p.line + 1}:{p.column + 1}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
