"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { AgentTask } from "@/lib/agent/taskList";
import { useT } from "@/lib/i18n";

type Shown = AgentTask["status"] | "paused";

const LABEL = {
  done: "panels.agent.taskDone",
  in_progress: "panels.agent.taskNow",
  paused: "panels.agent.taskPaused",
  pending: "panels.agent.taskTodo",
} as const satisfies Record<Shown, string>;

/** A tick, a filled dot (being worked on), a half-open ring (left unfinished) or an empty ring. */
function TaskMark({ status }: { status: Shown }) {
  const { t } = useT();
  const color = status === "done" ? "text-[var(--m-success)]" : status === "pending" ? "text-[var(--m-text-faint)]" : "text-[var(--m-accent)]";
  return (
    <svg className={`mt-[3px] h-3.5 w-3.5 shrink-0 ${color}`} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} role="img" aria-label={t(LABEL[status])}>
      <circle cx="8" cy="8" r="6.25" strokeDasharray={status === "paused" ? "3 2.5" : undefined} />
      {status === "done" && <path d="M5.2 8.2l2 2 3.7-4.2" strokeLinecap="round" strokeLinejoin="round" />}
      {status === "in_progress" && <circle cx="8" cy="8" r="2.75" fill="currentColor" stroke="none" className="motion-safe:animate-pulse" />}
    </svg>
  );
}

/**
 * The agent's task list, above the message box so it stays in view however far
 * the conversation scrolls. Open while there's work left, folded to one line
 * once everything is done; the user's own choice wins.
 */
export function AgentTaskList({ tasks, running }: { tasks: AgentTask[]; running: boolean }) {
  const { t } = useT();
  const listId = useId();
  const currentRef = useRef<HTMLLIElement>(null);
  const [choice, setChoice] = useState<boolean | null>(null);
  const done = tasks.filter((task) => task.status === "done").length;
  const allDone = done === tasks.length;
  const open = choice ?? !allDone;
  const currentIndex = tasks.findIndex((task) => task.status === "in_progress");

  // A long list scrolls inside its box: keep the task being worked on in sight.
  useEffect(() => {
    if (open) currentRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [open, currentIndex]);

  return (
    <section aria-label={t("panels.agent.tasks")} className="mb-2 rounded-xl border border-[var(--m-border-subtle)] bg-[var(--m-surface)]">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => setChoice(!open)}
        className="flex w-full items-center gap-2 rounded-xl px-3.5 py-2 text-start text-[12px]"
      >
        <span className="shrink-0 font-medium text-[var(--m-text)]">{t("panels.agent.tasks")}</span>
        <span className="shrink-0 text-[var(--m-text-muted)]">{t("panels.agent.tasksDone", { done, total: tasks.length })}</span>
        <span dir="auto" className="min-w-0 flex-1 truncate text-[var(--m-text-faint)]">
          {!open && currentIndex >= 0 ? tasks[currentIndex].title : ""}
        </span>
        <svg className={`h-3 w-3 shrink-0 text-[var(--m-text-faint)] transition-transform duration-150 ${open ? "" : "rotate-180"}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden>
          <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
        </svg>
      </button>
      {open && (
        // Focusable, so a list longer than its box can be scrolled from the keyboard.
        <ol id={listId} tabIndex={0} aria-label={t("panels.agent.tasks")} className="max-h-[min(190px,28vh)] space-y-1 overflow-y-auto px-3.5 pb-2.5">
          {tasks.map((task, i) => {
            const status: Shown = task.status === "in_progress" && !running ? "paused" : task.status;
            return (
              <li key={i} ref={i === currentIndex ? currentRef : undefined} className="flex items-start gap-2 text-[13px] leading-5">
                <TaskMark status={status} />
                <span dir="auto" className={`min-w-0 break-words ${status === "done" ? "text-[var(--m-text-faint)]" : status === "pending" ? "text-[var(--m-text-muted)]" : "text-[var(--m-text)]"}`}>
                  {task.title}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
