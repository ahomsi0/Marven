"use client";

import { useEffect, useRef, useState } from "react";
import { useMenuKeys } from "@/hooks/useMenuKeys";
import { AGENT_SAFETY_PROFILES, type AgentSafetyProfile } from "@/lib/agent/safety";
import { useT } from "@/lib/i18n";
import { Icon } from "./Icons";
import { menuClass } from "./settings/styles";

interface AgentAccessMenuProps {
  access: AgentSafetyProfile;
  /** The open folder's name. */
  folder: string;
  onChange: (access: AgentSafetyProfile) => void;
}

const TEXT = { "read-only": "readOnly", "ask-before-write": "ask", trusted: "full" } as const;

const ICON = { "read-only": "lock", "ask-before-write": "shield-check", trusted: "lock-open" } as const;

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
        className={`flex h-8 shrink-0 items-center gap-1.5 rounded-md px-1.5 text-ui transition-colors duration-150 hover:bg-[var(--m-surface-3)] ${
          access === "ask-before-write" ? "text-[var(--m-text-muted)] hover:text-[var(--m-text)]" : "text-[var(--m-warn)]"
        }`}
      >
        <Icon name={ICON[access]} />
        <span className="hidden @md:inline">{name}</span>
      </button>
      {open && (
        <div
          ref={menu}
          role="menu"
          aria-label={t("agent.access.title", { folder })}
          className={`absolute bottom-12 start-2 z-50 w-80 max-w-[calc(100%-1rem)] ${menuClass}`}
        >
          <p className="px-2.5 pt-1.5 pb-1 text-caption font-medium text-[var(--m-text-faint)]" aria-hidden>{t("agent.access.title", { folder })}</p>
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
              className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-1.5 text-start transition-colors duration-150 hover:bg-[var(--m-surface-3)] focus:bg-[var(--m-surface-3)]"
            >
              <Icon name={ICON[level]} className={`mt-px ${level === "ask-before-write" ? "text-[var(--m-text-muted)]" : "text-[var(--m-warn)]"}`} />
              <span className="min-w-0 flex-1">
                <span className="block text-ui font-medium text-[var(--m-text)]">{t(`agent.access.${TEXT[level]}`)}</span>
                <span className="block text-caption text-[var(--m-text-muted)]">{t(`agent.access.${TEXT[level]}Hint`)}</span>
              </span>
              <Icon name="check" className={`mt-px text-[var(--m-accent)] ${level === access ? "" : "invisible"}`} />
            </button>
          ))}
          <p className="px-2.5 pt-1 pb-1.5 text-caption text-[var(--m-text-muted)]">{t("agent.access.when")}</p>
        </div>
      )}
    </>
  );
}
