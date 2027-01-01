"use client";

import { useT } from "@/lib/i18n";
import { setAgentLayout, useAgentLayout, type AgentLayout } from "@/lib/agentLayout";

const LAYOUTS = [
  { id: "hybrid", name: "agentLayout.hybrid", hint: "agentLayout.hybridHint" },
  { id: "chat-first", name: "agentLayout.chatFirst", hint: "agentLayout.chatFirstHint" },
] as const;

/** A small drawing of the layout: lines are code, bubbles are the chat. */
function Sketch({ layout }: { layout: AgentLayout }) {
  const code = (
    <span className={`flex flex-col gap-1.5 p-2 ${layout === "hybrid" ? "flex-1" : "w-2/5 border-s border-[var(--m-border)]"}`}>
      {["w-3/5", "w-4/5", "w-2/5", "w-3/5"].map((w, i) => <span key={i} className={`h-[3px] rounded-full bg-[var(--m-text-faint)]/60 ${w}`} />)}
    </span>
  );
  const chat = (
    <span className={`flex flex-col gap-1.5 p-2 ${layout === "hybrid" ? "w-1/3 border-s border-[var(--m-border)]" : "flex-1"}`}>
      <span className="h-2 w-3/5 self-end rounded-sm bg-[var(--m-accent)]/60" />
      <span className="h-[3px] w-4/5 rounded-full bg-[var(--m-text-faint)]/60" />
      <span className="mt-auto h-2.5 w-full rounded-sm border border-[var(--m-border)]" />
    </span>
  );
  return (
    <span aria-hidden className="flex h-[72px] w-full overflow-hidden rounded-lg border border-[var(--m-border-subtle)] bg-[var(--m-bg)]">
      {layout === "hybrid" ? <>{code}{chat}</> : <>{chat}{code}</>}
    </span>
  );
}

/** Hybrid or Chat first. Saves the choice itself; used in setup and Settings → Appearance. */
export function AgentLayoutPicker() {
  const { t } = useT();
  const selected = useAgentLayout();
  return (
    <div role="radiogroup" aria-label={t("agentLayout.title")} className="grid grid-cols-2 gap-3">
      {LAYOUTS.map(({ id, name, hint }) => {
        const active = selected === id;
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => setAgentLayout(id)}
            className={`flex flex-col gap-2 rounded-xl border p-2.5 text-start transition-colors duration-150 ${
              active
                ? "border-[var(--m-accent)] bg-[var(--m-accent-soft)]"
                : "border-[var(--m-border-subtle)] bg-[var(--m-surface)] hover:border-[var(--m-border)] hover:bg-[var(--m-surface-2)]"
            }`}
          >
            <Sketch layout={id} />
            <span className="text-ui font-medium text-[var(--m-text)]">{t(name)}</span>
            <span className="text-caption text-[var(--m-text-muted)]">{t(hint)}</span>
          </button>
        );
      })}
    </div>
  );
}
