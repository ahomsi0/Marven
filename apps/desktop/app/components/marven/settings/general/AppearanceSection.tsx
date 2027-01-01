"use client";

import type { ThemeChoice } from "@/lib/theme";
import { getStoredTheme } from "@/lib/theme";
import { isMacPlatform } from "@/lib/keybindings";
import { useT } from "@/lib/i18n";
import { AgentLayoutPicker } from "../../AgentLayoutPicker";
import { Icon } from "../../Icons";
import { Group } from "../primitives";
import { pageClass } from "../styles";

/** The themes' own colours, as in globals.css (a test keeps them the same). */
export const THEME_PREVIEWS = [
  { id: "dark", bg: "#181818", sidebar: "#151515", surface: "#1f1f1f", surface2: "#262626", border: "#444444", text: "#f2f2f2", muted: "#b9b9b9", accent: "#6aa6f8" },
  { id: "light", bg: "#fafafa", sidebar: "#f5f5f5", surface: "#ffffff", surface2: "#f0f0f0", border: "#d4d4d4", text: "#141414", muted: "#474747", accent: "#245bb5" },
  { id: "midnight", bg: "#282c34", sidebar: "#20242a", surface: "#21252b", surface2: "#313741", border: "#4b5363", text: "#eef1f6", muted: "#bcc5d4", accent: "#6eb6f0" },
  { id: "aurora", bg: "#171521", sidebar: "#13111d", surface: "#1e1b2b", surface2: "#282338", border: "#473b5d", text: "#f4f0fb", muted: "#c0b6d6", accent: "#e2a86f" },
] as const;

interface AppearanceSectionProps {
  theme: ThemeChoice;
  setTheme: (theme: ThemeChoice) => void;
}

export function AppearanceSection({ theme, setTheme }: AppearanceSectionProps) {
  const { t: tr } = useT();

  return (
    <div className={pageClass}>
      <Group title={tr("settings.general.appearance")} hint={tr("settings.general.appearanceHint")}>
        <label className="mb-4 flex w-fit cursor-pointer items-center gap-2.5 text-row text-[var(--m-text)]">
          <input
            type="checkbox"
            checked={theme === "system"}
            onChange={(e) => setTheme(e.target.checked ? "system" : getStoredTheme())}
            className="h-4 w-4 accent-[var(--m-accent)]"
          />
          {tr("settings.general.themeSystem")}
        </label>
        <div className="grid grid-cols-2 gap-3">
          {THEME_PREVIEWS.map((t) => {
            const active = theme === t.id;
            const line = (width: string, color: string = t.muted) => (
              <span className={`h-[3px] shrink-0 rounded-full ${width}`} style={{ background: color, opacity: 0.7 }} />
            );
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTheme(t.id)}
                aria-pressed={active}
                className={`overflow-hidden rounded-lg border-2 text-start transition-colors ${
                  active ? "border-[var(--m-accent)]" : "border-[var(--m-border-subtle)] hover:border-[var(--m-border)]"
                }`}
              >
                {/* A small drawing of the app: sidebar, page with a message box, side panel */}
                <span aria-hidden className="flex h-[76px] w-full" style={{ background: t.bg }}>
                  <span className="flex w-1/4 flex-col gap-1.5 p-2" style={{ background: t.sidebar }}>
                    {line("w-3/4", t.text)}
                    {line("w-1/2")}
                    {line("w-2/3")}
                  </span>
                  <span className="flex flex-1 flex-col gap-1.5 p-2">
                    {line("w-4/5", t.text)}
                    {line("w-3/5")}
                    {line("w-2/3")}
                    <span
                      className="mt-auto flex h-4 items-center justify-end rounded-[4px] px-1"
                      style={{ background: t.surface2, border: `1px solid ${t.border}` }}
                    >
                      <span className="h-2 w-2 rounded-full" style={{ background: t.accent }} />
                    </span>
                  </span>
                  <span className="flex w-1/5 flex-col gap-1.5 p-2" style={{ background: t.surface }}>
                    {line("w-full")}
                    {line("w-2/3")}
                  </span>
                </span>
                <span className="flex items-center justify-between bg-[var(--m-surface)] px-3 py-2">
                  <span className="text-ui font-medium text-[var(--m-text)]">{tr(`settings.general.theme_${t.id}`)}</span>
                  {active && <Icon name="check" className="h-3.5 w-3.5 text-[var(--m-accent)]" />}
                </span>
              </button>
            );
          })}
        </div>
      </Group>
      <Group title={tr("agentLayout.title")} hint={tr("agentLayout.body")}>
        <AgentLayoutPicker />
      </Group>
      <p className="text-ui text-[var(--m-text-muted)]">{tr("settings.general.textSizeHint", { mod: isMacPlatform() ? "⌘" : "Ctrl" })}</p>
    </div>
  );
}
