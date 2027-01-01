"use client";

import { useT } from "@/lib/i18n";
import { SearchEnginePicker } from "../SearchEnginePicker";
import { Group, RadioDot } from "./primitives";
import { pageClass, pressRow } from "./styles";

interface BrowserPageProps {
  preferredBrowser: string;
  onSelectBrowser: (choice: string) => void;
}

export function BrowserPage({ preferredBrowser, onSelectBrowser }: BrowserPageProps) {
  const { t: tr } = useT();

  return (
    <div className={pageClass}>
      <Group title={tr("settings.browser.searchEngine")} hint={tr("settings.browser.searchEngineHint")}>
        <SearchEnginePicker />
      </Group>
      <Group title={tr("settings.browser.openLinks")} hint={tr("settings.browser.openLinksHint")}>
        {[
          { id: "default", label: tr("settings.browser.default"), description: tr("settings.browser.defaultHint") },
          { id: "chrome", label: "Google Chrome", description: "google.com/chrome" },
          { id: "firefox", label: "Firefox", description: "mozilla.org/firefox" },
          { id: "safari", label: "Safari", description: tr("settings.browser.safariHint") },
          { id: "edge", label: "Microsoft Edge", description: "microsoft.com/edge" },
          { id: "arc", label: "Arc", description: "arc.net" },
        ].map(({ id, label, description }) => {
          const active = preferredBrowser === id;
          return (
            <button key={id} type="button" aria-pressed={active} onClick={() => onSelectBrowser(id)} className={pressRow}>
              <RadioDot active={active} />
              <span className="min-w-0 flex-1">
                <span className="block text-row text-[var(--m-text)]">{label}</span>
                <span className="block text-ui text-[var(--m-text-muted)]">{description}</span>
              </span>
            </button>
          );
        })}
      </Group>
    </div>
  );
}
