"use client";

import { useEffect, useLayoutEffect, useRef, useState, useCallback } from "react";
import type { AIProvider } from "@/types";
import { Icon } from "./Icons";
import { useT } from "@/lib/i18n";
import { CLOUD_PROVIDERS, LOCAL_PROVIDERS, useProviderModels } from "@/hooks/useProviderModels";
import { fitMenu } from "@/lib/menuFit";

const MENU_WIDTH = 420;

// Re-export so InputBar can keep the same import path for shortModelName
export function shortModelName(name: string): string {
  const base = name.includes("/") ? name.split("/").pop()! : name;
  return base.replace(/-instruct.*$/, "").replace(/-\d{4}$/, "");
}

export const PROVIDER_LABELS: Record<AIProvider, string> = {
  groq:        "Groq",
  ollama:      "Ollama",
  nim:         "NIM",
  openrouter:  "OpenRouter",
  openai:      "OpenAI",
  anthropic:   "Anthropic",
  lmstudio:    "LM Studio",
  llamaserver: "llama-server",
  claudecode:  "Claude Code",
};

// Cloud vs local get their own colours everywhere they appear.
const KIND_TEXT = { cloud: "text-[var(--m-cloud)]", local: "text-[var(--m-local)]" } as const;
const providerKind = (p: AIProvider) => (LOCAL_PROVIDERS.includes(p) ? "local" : "cloud");

interface ModelSelectorProps {
  provider: AIProvider;
  selectedModel: string;
  direction?: "up" | "down";
  /**
   * The user picked `model` from `provider`. One call, so the parent updates
   * both together — two separate setters let the model land in the old
   * provider's slot.
   */
  onSelect: (provider: AIProvider, model: string) => void;
}

export function ModelSelector({
  provider,
  selectedModel,
  direction = "up",
  onSelect,
}: ModelSelectorProps) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  // The provider whose models the right pane shows — changes only on click.
  const [viewedProvider, setViewedProvider] = useState<AIProvider>(provider);
  const { enabledProviders, models, loading, errors, refreshEnabled, loadModels } = useProviderModels();
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);

  // No restore-on-mount here: the page persists chat and agent picks
  // separately, and a shared "last used" restore overwrote them on every mount.

  // On open: refresh settings and show the provider in use
  useEffect(() => {
    if (!open) return;
    refreshEnabled();
    setViewedProvider(provider);
    loadModels(provider);
  }, [open, provider, loadModels, refreshEnabled]);

  function viewProvider(p: AIProvider) {
    setViewedProvider(p);
    loadModels(p);
  }

  // Fit the menu to the window: up to MENU_WIDTH wide, and shifted toward the
  // start side when the picker sits near the far edge (a narrow Agent panel
  // clipped the model list). Works in RTL via margin-inline-start.
  const [menuFit, setMenuFit] = useState<{ width: number; shift: number }>({ width: MENU_WIDTH, shift: 0 });
  useLayoutEffect(() => {
    if (!open) return;
    const measure = () => {
      const el = ref.current;
      if (!el) return;
      setMenuFit(fitMenu(el.getBoundingClientRect(), window.innerWidth, MENU_WIDTH, getComputedStyle(el).direction === "rtl"));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [open]);

  // Close on outside click or Escape
  useEffect(() => {
    if (!open) return;
    function onMouse(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") close();
    }
    document.addEventListener("mousedown", onMouse);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onMouse);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close]);

  const shown = (p: AIProvider) => enabledProviders[p];
  const groups = [
    { id: "cloud" as const, label: t("input.cloud"), icon: "cloud" as const, providers: CLOUD_PROVIDERS.filter(shown) },
    { id: "local" as const, label: t("input.local"), icon: "cube" as const, providers: LOCAL_PROVIDERS.filter(shown) },
  ].filter((g) => g.providers.length > 0);

  const popoverPos =
    direction === "up"
      ? "absolute bottom-full start-0 mb-1.5"
      : "absolute top-full start-0 mt-1.5";

  return (
    // min-w-0 on both: as a flex item the picker must be able to shrink below
    // its label's width, or a long model name pushes the row's buttons (Send)
    // out of a narrow panel instead of truncating.
    // `flex` too: a <button> sizes to its content rather than filling a block
    // parent, so without a flex wrapper it overflowed under the Lite badge.
    <div ref={ref} className="relative flex min-w-0">
      {/* Trigger pill — sized to its label, capped so long model names truncate */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={t("input.modelPicker")}
        className="flex h-8 min-w-0 max-w-[240px] items-center gap-1.5 overflow-hidden rounded-md px-2 text-ui transition-colors hover:bg-[var(--m-surface-3)]"
      >
        {/* When space is tight both labels truncate, the provider ~4x faster
            than the model so the model name is the last to go; a narrow
            message box leaves the provider to the menu. The button
            clips (overflow-hidden) so nothing can spill under the Lite badge. */}
        <span className={`min-w-0 shrink-[4] truncate text-start @max-[440px]:hidden ${KIND_TEXT[providerKind(provider)]}`}>{PROVIDER_LABELS[provider]}</span>
        <span className="min-w-0 truncate text-start font-medium text-[var(--m-text)]">
          {selectedModel ? shortModelName(selectedModel) : "—"}
        </span>
        <Icon name="caret-down" className={`ms-auto h-3 w-3 text-[var(--m-text-faint)] transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={t("input.modelPicker")}
          style={{ width: menuFit.width, marginInlineStart: -menuFit.shift }}
          className={`${popoverPos} pop-in z-50 flex h-[280px] overflow-hidden rounded-xl border border-[var(--m-border-subtle)] bg-[var(--m-surface-2)] shadow-2xl`}
        >
          {groups.length === 0 ? (
            <div className="flex flex-1 items-center justify-center px-4 text-center text-ui text-[var(--m-text-muted)]">
              {t("input.enableBackends")}
            </div>
          ) : (
            <>
              {/* Providers — click to see their models */}
              <div className="w-[140px] shrink-0 overflow-y-auto border-e border-[var(--m-border-subtle)] p-1">
                {groups.map(({ id, label, icon, providers }) => (
                  <div key={id} className="mb-1.5 last:mb-0">
                    <p className="flex items-center gap-1.5 px-2.5 pb-1 pt-1.5 text-caption font-medium text-[var(--m-text-faint)]">
                      <Icon name={icon} className={`h-3.5 w-3.5 ${KIND_TEXT[id]}`} />
                      {label}
                    </p>
                    {providers.map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => viewProvider(p)}
                        aria-pressed={viewedProvider === p}
                        className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start text-ui transition-colors ${
                          viewedProvider === p
                            ? "bg-[var(--m-surface-3)] text-[var(--m-text)]"
                            : "text-[var(--m-text-muted)] hover:bg-[var(--m-surface-3)]/60 hover:text-[var(--m-text)]"
                        }`}
                      >
                        <span className="flex-1 truncate">{PROVIDER_LABELS[p]}</span>
                        {p === provider && (
                          <span title={t("input.inUse")} className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--m-accent)]" />
                        )}
                      </button>
                    ))}
                  </div>
                ))}
              </div>

              {/* Models of the selected provider */}
              <div className="flex min-w-0 flex-1 flex-col">
                <p className="shrink-0 px-3.5 pb-1 pt-2.5 text-caption font-medium text-[var(--m-text-faint)]">
                  {PROVIDER_LABELS[viewedProvider]}
                </p>
                <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-1">
                  {loading.has(viewedProvider) ? (
                    <div className="flex h-full items-center justify-center text-ui text-[var(--m-text-muted)]">{t("input.loadingModels")}</div>
                  ) : errors[viewedProvider] ? (
                    <div className="flex h-full flex-col justify-center px-2">
                      <div className="text-ui text-[var(--m-text)]">
                        {t("input.providerUnavailable", { provider: PROVIDER_LABELS[viewedProvider] })}
                      </div>
                      <div className="mt-1 break-words text-caption text-[var(--m-text-muted)]">{errors[viewedProvider]}</div>
                    </div>
                  ) : models[viewedProvider].length === 0 ? (
                    <div className="flex h-full items-center justify-center text-ui text-[var(--m-text-muted)]">{t("input.noModels")}</div>
                  ) : (
                    models[viewedProvider].map((m) => {
                      const isActive = m === selectedModel && viewedProvider === provider;
                      return (
                        <button
                          key={m}
                          type="button"
                          onClick={() => {
                            onSelect(viewedProvider, m);
                            close();
                          }}
                          title={m}
                          className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start transition-colors hover:bg-[var(--m-surface-3)] ${
                            isActive ? "bg-[var(--m-surface-3)]" : ""
                          }`}
                        >
                          <span dir="ltr" className={`flex-1 truncate text-ui text-[var(--m-text)] ${isActive ? "font-medium" : ""}`}>
                            {shortModelName(m)}
                          </span>
                          {isActive && <Icon name="check" className="h-3.5 w-3.5 text-[var(--m-accent)]" />}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
