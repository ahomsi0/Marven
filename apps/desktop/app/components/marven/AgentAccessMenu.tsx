"use client";

import { useEffect, useRef, useState } from "react";
import { useMenuKeys } from "@/hooks/useMenuKeys";
import { AGENT_SAFETY_PROFILES, type AgentSafetyProfile } from "@/lib/agent/safety";
import { useT } from "@/lib/i18n";

interface AgentAccessMenuProps {
  access: AgentSafetyProfile;
  /** The open folder's name. */
  folder: string;
  onChange: (access: AgentSafetyProfile) => void;
}

const TEXT = { "read-only": "readOnly", "ask-before-write": "ask", trusted: "full" } as const;

function Glyph({ access }: { access: AgentSafetyProfile }) {
  return (
    <svg className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden>
      {access === "ask-before-write" ? (
        <path d="M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6Zm-3 9 2 2 4-4" />
      ) : (
        <>
          <rect x="5" y="11" width="14" height="10" rx="1.5" />
          <path d={access === "trusted" ? "M8 11V7.5a4 4 0 0 1 7.6-1.7" : "M8 11V7.5a4 4 0 0 1 8 0V11"} />
        </>
      )}
    </svg>
  );
}

/**
 * The one place that says what the agent may do in the open folder. Its menu
 * is placed against the nearest positioned parent (the message box), so it
 * stays inside a narrow chat column.
 */
export function AgentAccessMenu({ access, folder, onChange }: AgentAccessMenuProps) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useMenuKeys(menu, open, () => setOpen(false));

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    const onDown = (e: MouseEvent) => {
      const at = e.target as Node;
      if (!menu.current?.contains(at) && !button.current?.contains(at)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const name = t(`agent.access.${TEXT[access]}`);
  return (
    <>
      <button
        ref={button}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("agent.access.label", { level: name })}
        title={t("agent.access.label", { level: name })}
        className={`flex h-7 shrink-0 items-center gap-1.5 rounded-md px-1.5 text-[12px] transition-colors hover:bg-[var(--m-surface-3)] ${
          access === "ask-before-write" ? "text-[var(--m-text-muted)] hover:text-[var(--m-text)]" : "text-[var(--m-warn)]"
        }`}
      >
        <Glyph access={access} />
        <span className="hidden @md:inline">{name}</span>
      </button>
      {open && (
        <div
          ref={menu}
          role="menu"
          aria-label={t("agent.access.title", { folder })}
          className="absolute bottom-11 start-2 z-50 w-80 max-w-[calc(100%-1rem)] rounded-lg border border-[var(--m-border)] bg-[var(--m-surface-2)] p-1 shadow-2xl"
        >
          <p className="px-2.5 pt-1.5 pb-1 text-[12px] text-[var(--m-text-muted)]" aria-hidden>{t("agent.access.title", { folder })}</p>
          {AGENT_SAFETY_PROFILES.map((level) => (
            <button
              key={level}
              type="button"
              role="menuitemradio"
              aria-checked={level === access}
              onClick={() => {
                setOpen(false);
                button.current?.focus();
                if (level !== access) onChange(level);
              }}
              className="flex w-full items-start gap-2 rounded-md px-2.5 py-1.5 text-start hover:bg-[var(--m-surface-3)] focus:bg-[var(--m-surface-3)]"
            >
              <span className={`mt-0.5 ${level === "ask-before-write" ? "text-[var(--m-text-muted)]" : "text-[var(--m-warn)]"}`}><Glyph access={level} /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-[12px] font-medium text-[var(--m-text)]">{t(`agent.access.${TEXT[level]}`)}</span>
                <span className="block text-[12px] leading-[1.45] text-[var(--m-text-muted)]">{t(`agent.access.${TEXT[level]}Hint`)}</span>
              </span>
              <svg className={`mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--m-accent)] ${level === access ? "" : "invisible"}`} fill="none" stroke="currentColor" strokeWidth={2.2} viewBox="0 0 24 24" aria-hidden>
                <path strokeLinecap="round" strokeLinejoin="round" d="m5 13 4 4L19 7" />
              </svg>
            </button>
          ))}
          <p className="px-2.5 pt-1 pb-1.5 text-[12px] leading-[1.45] text-[var(--m-text-faint)]">{t("agent.access.when")}</p>
        </div>
      )}
    </>
  );
}
