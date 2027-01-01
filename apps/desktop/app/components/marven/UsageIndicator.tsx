"use client";

// Small circular indicator that sits next to the model picker. Click to open
// a popover with token usage details. Modeled on Claude Code's status pill —
// a faint ring whose stroke fills as the conversation consumes more of the
// model's context window.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { TokenUsage, AIProvider } from "@/types";
import { useT } from "@/lib/i18n";
import { PROVIDER_LABELS } from "./ModelSelector";

interface UsageIndicatorProps {
  usage: TokenUsage;
  provider: AIProvider;
  model: string;
  // Popover alignment relative to the button. "right" anchors the popover's
  // right edge to the button (extends leftward) — fits the narrow agent panel.
  // "left" anchors the popover's left edge — looks better above the wide chat
  // input bar where there's room to the right.
  align?: "left" | "right";
}

// Rough context-window sizes by model family. Used purely to drive the visual
// fill — actual API limits vary slightly per checkpoint.
function contextWindowFor(provider: AIProvider, model: string): number {
  const m = model.toLowerCase();
  // Claude Code's models go by short names: "opus", "sonnet", "haiku".
  if (provider === "claudecode") return m.includes("haiku") ? 200_000 : 1_000_000;
  if (m.includes("claude-haiku-4")) return 200_000;
  if (m.includes("claude")) return 1_000_000;
  if (m.includes("gpt-oss")) return 131_072;
  if (m.includes("gpt-6")) return 1_050_000;
  if (m.includes("nemotron-3")) return 1_000_000;
  if (m.includes("gemma-4")) return 262_144;
  if (m.includes("qwen3.8")) return 131_072;
  if (m.includes("gpt-4o")) return 128_000;
  if (m.includes("gpt-4")) return 128_000;
  if (m.includes("o1") || m.includes("o3")) return 128_000;
  if (m.includes("llama-3.3")) return 128_000;
  if (m.includes("llama-3.1-8b")) return 131_072;
  if (m.includes("llama-3.1-70b")) return 131_072;
  if (m.includes("llama-3")) return 8_192;
  if (m.includes("mixtral")) return 32_768;
  if (m.includes("gemma")) return 8_192;
  if (m.includes("qwen")) return 32_768;
  if (m.includes("deepseek")) return 128_000;
  if (m.includes("nemotron")) return 128_000;
  return 32_000;
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toString();
}

/** Space kept between the box and the window's edge, in pixels. */
const EDGE = 8;

export function UsageIndicator({ usage, provider, model, align = "right" }: UsageIndicatorProps) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  // Close on click outside / Escape.
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        buttonRef.current && !buttonRef.current.contains(target) &&
        popoverRef.current && !popoverRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onClick);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // The ring's place depends on the names beside it, so the box can reach past
  // the window's edge: move it back inside.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const el = popoverRef.current;
      if (!el) return;
      el.style.transform = "";
      const { left, right } = el.getBoundingClientRect();
      const over = right - (document.documentElement.clientWidth - EDGE);
      const shift = Math.max(over > 0 ? -over : 0, EDGE - left);
      if (over > 0 || left < EDGE) el.style.transform = `translateX(${shift}px)`;
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open]);

  const ctxWindow = contextWindowFor(provider, model);
  // The fill is the size of the latest request, not the running total: every
  // message sends the earlier ones again, so the total only ever grows.
  // Missing for conversations saved before it was recorded.
  const context = usage.contextTokens;
  const pct = Math.min(1, (context ?? 0) / Math.max(1, ctxWindow));
  const percent = context === undefined ? "—" : `${(pct * 100).toFixed(1)}%`;
  // SVG circumference for a 7px radius (stroke draws inside the 16x16 box).
  const r = 7;
  const circumference = 2 * Math.PI * r;
  const dashOffset = circumference * (1 - pct);
  const sourceLabel = usage.source === "estimated" ? t("usage.estimated") : t("usage.actual");

  return (
    <div className="relative shrink-0">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={t("usage.button", { percent, tokens: usage.totalTokens.toLocaleString() })}
        title={t("usage.button", { percent, tokens: usage.totalTokens.toLocaleString() })}
        className="icon-button h-8 w-8 @max-xs:w-7"
      >
        <svg viewBox="0 0 16 16" className="h-4 w-4 -rotate-90" aria-hidden>
          {/* Track */}
          <circle
            cx="8"
            cy="8"
            r={r}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            opacity="0.25"
          />
          {/* Fill */}
          <circle
            cx="8"
            cy="8"
            r={r}
            fill="none"
            stroke="var(--m-accent)"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            style={{ transition: "stroke-dashoffset 0.4s ease" }}
          />
        </svg>
      </button>

      {open && (
        <div
          ref={popoverRef}
          data-usage-popover
          className={`absolute bottom-full ${align === "left" ? "start-0" : "end-0"} z-40 mb-2 w-[240px] max-w-[calc(100vw-16px)]`}
        >
          {/* Its own box: the opening animation would throw off the measuring above. */}
          <div className="pop-in rounded-xl border border-[var(--m-border-subtle)] bg-[var(--m-surface-2)] p-3 shadow-2xl">
            <div className="mb-2 text-ui font-medium text-[var(--m-text)]">
              {t("usage.title")}
            </div>

            <div className="space-y-1.5 text-ui">
              <Row label={t("usage.source")} value={sourceLabel} />
              <Row label={t("usage.prompt")} value={formatTokens(usage.promptTokens)} />
              <Row label={t("usage.completion")} value={formatTokens(usage.completionTokens)} />
              <Row label={t("usage.total")} value={formatTokens(usage.totalTokens)} strong />
            </div>

            <div className="my-2.5 h-px bg-[var(--m-border-subtle)]" />

            <div className="space-y-1.5 text-ui">
              <Row label={t("usage.provider")} value={PROVIDER_LABELS[provider]} />
              <Row label={t("usage.model")} value={model || "—"} mono />
              <Row label={t("usage.context")} value={context === undefined ? "—" : `${formatTokens(context)} / ${formatTokens(ctxWindow)}`} />
            </div>

            <div className="mt-2 h-1 overflow-hidden rounded-full bg-[var(--m-surface-3)]">
              <div
                className="h-full rounded-full bg-[var(--m-accent)] transition-all"
                style={{ width: `${(pct * 100).toFixed(1)}%` }}
              />
            </div>
            <div className="mt-1.5 text-end text-caption text-[var(--m-text-faint)]">
              {context === undefined ? t("usage.unknown") : t("usage.ofContext", { percent })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Row({ label, value, strong, mono }: { label: string; value: string; strong?: boolean; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="shrink-0 text-[var(--m-text-muted)]">{label}</span>
      <span
        dir="auto"
        className={[
          "min-w-0 break-words text-end text-[var(--m-text)]",
          strong ? "font-medium" : "",
          mono ? "font-mono text-caption" : "",
        ].filter(Boolean).join(" ")}
      >
        {value}
      </span>
    </div>
  );
}
