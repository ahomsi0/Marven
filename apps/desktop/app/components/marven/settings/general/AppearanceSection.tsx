"use client";

import type { ThemeChoice } from "@/lib/theme";
import { getStoredTheme } from "@/lib/theme";
import { isMacPlatform } from "@/lib/keybindings";
import { useT } from "@/lib/i18n";
import { AgentLayoutPicker } from "../../AgentLayoutPicker";

interface AppearanceSectionProps {
  theme: ThemeChoice;
  setTheme: (theme: ThemeChoice) => void;
}

export function AppearanceSection({ theme, setTheme }: AppearanceSectionProps) {
  const { t: tr } = useT();

  return (
    <div>
      <h3 className="mb-1 text-[13px] font-medium text-[var(--m-text)]">{tr("settings.general.appearance")}</h3>
      <p className="mb-3 text-[12px] text-[var(--m-text-faint)]">{tr("settings.general.appearanceHint")}</p>
      <label className="mb-3 flex w-fit cursor-pointer items-center gap-2 text-[12px] text-[var(--m-text)]">
        <input
          type="checkbox"
          checked={theme === "system"}
          onChange={(e) => setTheme(e.target.checked ? "system" : getStoredTheme())}
          className="accent-[var(--m-accent)]"
        />
        {tr("settings.general.themeSystem")}
      </label>
      <div className="grid grid-cols-2 gap-3">
        {([
          {
            id: "dark" as const,
            label: "Dark",
            bg: "#1a1a1a",
            surface: "#1e1e1e",
            surface2: "#252525",
            border: "#333",
            text: "#d4d4d4",
            muted: "#888",
            accent: "#d19a66",
          },
          {
            id: "light" as const,
            label: "Light",
            bg: "#fafafa",
            surface: "#ffffff",
            surface2: "#f0f0f0",
            border: "#d4d4d4",
            text: "#181818",
            muted: "#565656",
            accent: "#81562c",
          },
          {
            id: "midnight" as const,
            label: "Midnight",
            bg: "#282c34",
            surface: "#21252b",
            surface2: "#2c313a",
            border: "#3e4451",
            text: "#abb2bf",
            muted: "#636d83",
            accent: "#61afef",
          },
          {
            id: "aurora" as const,
            label: "Aurora",
            bg: "#1a1229",
            surface: "#1f1735",
            surface2: "#271e40",
            border: "#3d2f5e",
            text: "#f0e6d3",
            muted: "#b994e0",
            accent: "#f97ef8",
          },
        ]).map((t) => {
          const active = theme === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTheme(t.id)}
              aria-pressed={active}
              className={`group relative overflow-hidden rounded-lg border-2 transition-all ${
                active
                  ? "border-[var(--m-accent)]"
                  : "border-[var(--m-border)] hover:border-[var(--m-text-faint)]"
              }`}
            >
              {/* Mini app mockup */}
              <div
                className="flex h-[56px] w-full overflow-hidden"
                style={{ background: t.bg }}
              >
                {/* Left sidebar */}
                <div
                  className="flex w-1/4 flex-col gap-0.5 p-1"
                  style={{ background: t.surface, borderRight: `1px solid ${t.border}` }}
                >
                  <div className="h-[2px] w-3/4 rounded-sm" style={{ background: t.text, opacity: 0.7 }} />
                  <div className="h-[2px] w-1/2 rounded-sm" style={{ background: t.muted, opacity: 0.6 }} />
                  <div className="h-[2px] w-2/3 rounded-sm" style={{ background: t.muted, opacity: 0.6 }} />
                </div>
                {/* Editor */}
                <div className="flex flex-1 flex-col gap-0.5 p-1">
                  <div className="flex gap-0.5">
                    <div className="h-1 w-3 rounded-sm" style={{ background: t.surface2 }} />
                    <div className="h-1 w-1 rounded-sm" style={{ background: t.accent }} />
                  </div>
                  <div className="mt-0.5 space-y-[1px]">
                    <div className="h-[1px] w-4/5" style={{ background: t.text, opacity: 0.7 }} />
                    <div className="h-[1px] w-3/5" style={{ background: t.muted, opacity: 0.6 }} />
                    <div className="h-[1px] w-2/3" style={{ background: t.text, opacity: 0.7 }} />
                  </div>
                </div>
                {/* Right panel */}
                <div
                  className="w-1/4 p-1"
                  style={{ background: t.surface, borderLeft: `1px solid ${t.border}` }}
                >
                  <div className="h-[2px] w-full rounded-sm" style={{ background: t.muted, opacity: 0.5 }} />
                </div>
              </div>
              {/* Label bar */}
              <div
                className={`flex items-center justify-between border-t px-2.5 py-1 ${
                  active
                    ? "border-[var(--m-accent)]/30 bg-[var(--m-accent)]/10"
                    : "border-[var(--m-border-subtle)] bg-[var(--m-surface)]"
                }`}
              >
                <span className={`text-[12px] font-medium ${active ? "text-[var(--m-accent)]" : "text-[var(--m-text)]"}`}>
                  {tr(`settings.general.theme_${t.id}`)}
                </span>
                {active && (
                  <svg className="h-2.5 w-2.5 text-[var(--m-accent)]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                  </svg>
                )}
              </div>
            </button>
          );
        })}
      </div>
      <h3 className="mb-1 mt-6 text-[13px] font-medium text-[var(--m-text)]">{tr("agentLayout.title")}</h3>
      <p className="mb-3 text-[12px] text-[var(--m-text-faint)]">{tr("agentLayout.body")}</p>
      <AgentLayoutPicker />
      <p className="mt-6 text-[12px] text-[var(--m-text-muted)]">{tr("settings.general.textSizeHint", { mod: isMacPlatform() ? "⌘" : "Ctrl" })}</p>
    </div>
  );
}
