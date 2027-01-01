"use client";

import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n";
import { RadioDot } from "./settings/primitives";
import { pressRow } from "./settings/styles";
import { DEFAULT_SEARCH_ENGINE, SEARCH_ENGINES, type SearchEngineId } from "@/lib/inAppBrowser";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const electron = (): any => (typeof window !== "undefined" ? (window as any).marvenElectron : null);

/**
 * Radio list of search engines for the in-app browser. Reads and saves the
 * `browserSearchEngine` setting itself; used in onboarding and Settings → Browser.
 */
export function SearchEnginePicker() {
  const { t } = useT();
  const [selected, setSelected] = useState<SearchEngineId>(DEFAULT_SEARCH_ENGINE.id);

  useEffect(() => {
    const el = electron();
    if (!el) return;
    let live = true;
    void el.getSettings().then((s: { browserSearchEngine?: string }) => {
      const saved = SEARCH_ENGINES.find((e) => e.id === s.browserSearchEngine);
      if (live && saved) setSelected(saved.id);
    });
    return () => {
      live = false;
    };
  }, []);

  function choose(id: SearchEngineId) {
    setSelected(id);
    void electron()?.saveSettings({ browserSearchEngine: id }).catch(() => {});
  }

  return (
    <div role="radiogroup" aria-label={t("searchEngines.label")} className="flex flex-col">
      {SEARCH_ENGINES.map((engine) => {
        const active = selected === engine.id;
        return (
          <button
            key={engine.id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => choose(engine.id)}
            className={pressRow}
          >
            <RadioDot active={active} />
            <span className="min-w-0 flex-1">
              <span className="block text-row text-[var(--m-text)]">
                {engine.name}
                {engine.id === DEFAULT_SEARCH_ENGINE.id && (
                  <span className="ms-2 text-caption text-[var(--m-text-faint)]">{t("searchEngines.default")}</span>
                )}
              </span>
              <span className="block text-ui text-[var(--m-text-muted)]">{t(`searchEngines.${engine.id}`)}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
