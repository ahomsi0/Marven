"use client";

import { useT } from "@/lib/i18n";
import { SearchEnginePicker } from "../SearchEnginePicker";

interface BrowserPageProps {
  preferredBrowser: string;
  onSelectBrowser: (choice: string) => void;
}

export function BrowserPage({ preferredBrowser, onSelectBrowser }: BrowserPageProps) {
  const { t: tr } = useT();

  return (
    <div className="space-y-6">
      <div>
        <h3 className="mb-1 text-[13px] font-medium text-[var(--m-text)]">{tr("settings.browser.searchEngine")}</h3>
        <p className="mb-3 text-[12px] text-[var(--m-text-faint)]">{tr("settings.browser.searchEngineHint")}</p>
        <SearchEnginePicker />
      </div>
      <div>
        <h3 className="mb-1 text-[13px] font-medium text-[var(--m-text)]">{tr("settings.browser.openLinks")}</h3>
        <p className="mb-3 text-[12px] text-[var(--m-text-faint)]">{tr("settings.browser.openLinksHint")}</p>
        <div className="space-y-4">
      {(
        [
          {
            id: "default",
            label: tr("settings.browser.default"),
            description: tr("settings.browser.defaultHint"),
          },
          {
            id: "chrome",
            label: "Google Chrome",
            description: "google.com/chrome",
          },
          {
            id: "firefox",
            label: "Firefox",
            description: "mozilla.org/firefox",
          },
          {
            id: "safari",
            label: "Safari",
            description: tr("settings.browser.safariHint"),
          },
          {
            id: "edge",
            label: "Microsoft Edge",
            description: "microsoft.com/edge",
          },
          { id: "arc", label: "Arc", description: "arc.net" },
        ] as { id: string; label: string; description: string }[]
      ).map(({ id, label, description }) => {
        const active = preferredBrowser === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => onSelectBrowser(id)}
            className={`w-full flex items-center gap-3 rounded-lg border px-4 py-3 transition-all text-start ${
              active
                ? "border-[var(--m-accent)]/50 bg-[var(--m-accent)]/8"
                : "border-[var(--m-border-subtle)] bg-[var(--m-surface)] hover:border-[var(--m-border)] hover:bg-[var(--m-surface-2)]"
            }`}
          >
            <span
              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors ${
                active
                  ? "border-[var(--m-accent)] bg-[var(--m-accent)]/20"
                  : "border-[var(--m-border)]"
              }`}
            >
              {active && (
                <span className="h-2 w-2 rounded-full bg-[var(--m-accent)]" />
              )}
            </span>
            <span className="flex-1 min-w-0">
              <span
                className={`block font-mono text-[12px] ${
                  active ? "text-[var(--m-accent)]" : "text-[var(--m-text)]"
                }`}
              >
                {label}
              </span>
              <span className="block font-mono text-[12px] text-[var(--m-text-faint)] mt-0.5">
                {description}
              </span>
            </span>
          </button>
        );
      })}
        </div>
      </div>
    </div>
  );
}
