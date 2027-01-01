"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { AgentTask } from "@/lib/agent/taskList";
import { useT } from "@/lib/i18n";
import { Icon } from "./Icons";

type Shown = AgentTask["status"] | "paused";

const LABEL = {
  done: "panels.agent.taskDone",
  in_progress: "panels.agent.taskNow",
  paused: "panels.agent.taskPaused",
  pending: "panels.agent.taskTodo",
} as const satisfies Record<Shown, string>;

/** A tick, a turning ring (being worked on), a broken ring (left unfinished) or an empty ring. */
function TaskMark({ status }: { status: Shown }) {
  const { t } = useT();
  return (
    <span role="img" aria-label={t(LABEL[status])} className="flex h-[18px] w-4 shrink-0 items-center justify-center">
      {status === "done" ? (
        <Icon name="check-circle-fill" className="text-[var(--m-success)]" />
      ) : status === "in_progress" ? (
        <Icon name="circle-notch" className="animate-spin text-[var(--m-accent)] [animation-duration:1.6s]" />
      ) : (
        <span className={`h-3.5 w-3.5 rounded-full border-[1.5px] border-[var(--m-text-faint)] ${status === "paused" ? "border-dashed" : ""}`} />
      )}
    </span>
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
        className="group flex w-full items-center gap-2 rounded-xl px-3.5 py-2 text-start text-ui"
      >
        <span className="shrink-0 font-medium text-[var(--m-text)]">{t("panels.agent.tasks")}</span>
        <span className="shrink-0 text-caption text-[var(--m-text-faint)]">{t("panels.agent.tasksDone", { done, total: tasks.length })}</span>
        <span dir="auto" className="min-w-0 flex-1 truncate text-[var(--m-text-muted)]">
          {!open && currentIndex >= 0 ? tasks[currentIndex].title : ""}
        </span>
        <Icon name="caret-down" className={`h-3.5 w-3.5 text-[var(--m-text-muted)] transition duration-150 group-hover:text-[var(--m-text)] ${open ? "" : "rotate-180"}`} />
      </button>
      {open && (
        // Focusable, so a list longer than its box can be scrolled from the keyboard.
        <ol id={listId} tabIndex={0} aria-label={t("panels.agent.tasks")} className="max-h-[min(190px,28vh)] space-y-1.5 overflow-y-auto px-3.5 pb-3">
          {tasks.map((task, i) => {
            const status: Shown = task.status === "in_progress" && !running ? "paused" : task.status;
            return (
              <li key={i} ref={i === currentIndex ? currentRef : undefined} className="flex items-start gap-2 text-ui">
                <TaskMark status={status} />
                <span dir="auto" className={`min-w-0 break-words ${status === "done" ? "text-[var(--m-text-faint)]" : status === "pending" ? "text-[var(--m-text-muted)]" : "font-medium text-[var(--m-text)]"}`}>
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
