"use client";

import { useState, useEffect } from "react";
import type { ApprovalScope, BrowserActionKind, ToolCallState } from "@/types";
import { useT } from "@/lib/i18n";
import { hostOf } from "@/lib/inAppBrowser";
import { BrowserApprovalCard } from "./browser/BrowserApprovalCard";
import { actionKey } from "./browser/actionText";
import { isolate, marked } from "./browser/isolate";

const APPROVAL_TIMEOUT_SECONDS = 60;

/** A file diff, or with `text` what a call without one would do: wrapped and never cut, so all of it can be read. */
function DiffBlock({ diff, text = false }: { diff: string; text?: boolean }) {
  const { t } = useT();
  const lines = diff.split("\n");
  const [showAll, setShowAll] = useState(false);
  const COLLAPSE = 60;
  const isLong = !text && lines.length > COLLAPSE;
  const visible = isLong && !showAll ? lines.slice(0, COLLAPSE) : lines;

  function lineColor(line: string): string {
    if (text) return "text-[var(--m-text)]";
    if (line.startsWith("+++") || line.startsWith("---")) return "text-[var(--m-text-faint)]";
    if (line.startsWith("+")) return "text-[var(--m-success)]";
    if (line.startsWith("-")) return "text-[var(--m-danger)]";
    if (line.startsWith("@@")) return "text-[var(--m-text-faint)]";
    return "text-[var(--m-text-muted)]";
  }

  return (
    <div className="border-t border-[var(--m-border-subtle)]">
      <div className={`overflow-y-auto bg-[var(--m-bg)] ${text ? "max-h-[60vh]" : "max-h-[300px]"}`}>
        <pre dir="ltr" className={`px-3 py-2 text-[12px] font-mono leading-relaxed select-text ${text ? "whitespace-pre-wrap [overflow-wrap:anywhere]" : ""}`}>
          {visible.map((line, i) => (
            <span key={i} className={lineColor(line)}>
              {line}
              {"\n"}
            </span>
          ))}
        </pre>
      </div>
      {isLong && !showAll && (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className="w-full py-1 text-center text-[12px] text-[var(--m-text-faint)] hover:text-[var(--m-text-muted)] border-t border-[var(--m-border-subtle)]"
        >
          {t("approval.showMore", { n: lines.length - COLLAPSE })}
        </button>
      )}
    </div>
  );
}

// Subtle gold-tinted SVG glyphs that match the rest of the workspace look
function ToolGlyph({ tool }: { tool: string }) {
  const cls = "h-3 w-3 shrink-0 text-[var(--m-accent)]";
  const stroke = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  switch (tool) {
    case "list_files":
      return <svg className={cls} viewBox="0 0 24 24" {...stroke}><path d="M2.25 12.75V12A2.25 2.25 0 014.5 9.75h15A2.25 2.25 0 0121.75 12v.75m-8.69-6.44l-2.12-2.12a1.5 1.5 0 00-1.061-.44H4.5A2.25 2.25 0 002.25 6v8.25" /></svg>;
    case "read_file":
      return <svg className={cls} viewBox="0 0 24 24" {...stroke}><path d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5A3.375 3.375 0 0010.125 2.25H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" /></svg>;
    case "write_file":
      return <svg className={cls} viewBox="0 0 24 24" {...stroke}><path d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931z" /></svg>;
    case "run_command":
      return <svg className={cls} viewBox="0 0 24 24" {...stroke}><path d="M6.75 7.5l3 2.25-3 2.25M12.75 12.75h4.5" /><rect x="2.5" y="3" width="19" height="18" rx="2" /></svg>;
    case "search_files":
      return <svg className={cls} viewBox="0 0 24 24" {...stroke}><circle cx="11" cy="11" r="6" /><path d="M20 20l-4-4" /></svg>;
    case "web_search":
    case "fetch_url":
      return <svg className={cls} viewBox="0 0 24 24" {...stroke}><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 010 18M12 3a14 14 0 000 18" /></svg>;
    case "remember":
      return <svg className={cls} viewBox="0 0 24 24" {...stroke}><path d="M12 6.042A8.967 8.967 0 006 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 016 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 016-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0018 18a8.967 8.967 0 00-6 2.292m0-14.25v14.25" /></svg>;
    default:
      if (tool.startsWith("browser_")) {
        return <svg className={cls} viewBox="0 0 24 24" {...stroke}><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 010 18M12 3a14 14 0 000 18" /></svg>;
      }
      if (tool.startsWith("git_")) {
        return <svg className={cls} viewBox="0 0 24 24" {...stroke}><circle cx="6" cy="6" r="2" /><circle cx="18" cy="18" r="2" /><circle cx="6" cy="18" r="2" /><path d="M6 8v8M8 18h8M18 16V8a2 2 0 00-2-2H8" /></svg>;
      }
      return <svg className={cls} viewBox="0 0 24 24" {...stroke}><circle cx="12" cy="12" r="9" /><path d="M12 8v4M12 16h.01" /></svg>;
  }
}

interface ToolCallCardProps {
  toolCall: ToolCallState;
  onApprove?: (callId: string, accept: boolean, scope?: ApprovalScope) => void;
}

function basename(p: string): string {
  return p.split("/").filter(Boolean).pop() ?? p;
}

function ArgSummary({ tool, args }: { tool: string; args: Record<string, unknown> | null }) {
  if (!args) return null;
  if (tool === "read_file" || tool === "write_file" || tool === "list_files") {
    const raw = String(args.path ?? "");
    if (!raw) return null;
    return <span className="truncate font-mono text-[12px] text-[var(--m-text-muted)]" title={raw}>{basename(raw) || raw}</span>;
  }
  if (tool === "run_command") {
    const cmd = String(args.command ?? "");
    return <span className="truncate font-mono text-[12px] text-[var(--m-text-muted)]" title={cmd}>{cmd}</span>;
  }
  if (tool === "search_files") {
    return <span className="truncate font-mono text-[12px] text-[var(--m-text-muted)]">&quot;{String(args.query ?? "")}&quot;</span>;
  }
  if (tool === "web_search") {
    return <span className="truncate font-mono text-[12px] text-[var(--m-text-muted)]">&quot;{String(args.query ?? "")}&quot;</span>;
  }
  if (tool === "fetch_url") {
    const url = String(args.url ?? "");
    return <span className="truncate font-mono text-[12px] text-[var(--m-text-muted)]" title={url}>{url.replace(/^https?:\/\//, "").split("/")[0]}</span>;
  }
  if (tool.startsWith("git_")) {
    const message = String(args.message ?? args.target ?? args.name ?? args.path ?? "");
    if (message) return <span className="truncate font-mono text-[12px] text-[var(--m-text-muted)]">{message}</span>;
  }
  return null;
}


const BROWSER_KINDS: readonly BrowserActionKind[] = [
  "open", "history", "read", "screenshot", "tabs", "wait", "scroll", "click", "type", "press", "select",
];

function browserKind(tool: string): BrowserActionKind | null {
  const kind = tool.startsWith("browser_") ? tool.slice("browser_".length) : "";
  return BROWSER_KINDS.find((k) => k === kind) ?? null;
}

// What a browser call acts on, from the model's own arguments: shown as plain
// text, and kept short.
function browserTarget(kind: BrowserActionKind, args: Record<string, unknown> | null): string {
  const a = args ?? {};
  const text = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).slice(0, 80) : "");
  if (kind === "open") return hostOf(text(a.url)) || text(a.url);
  if (kind === "history" || kind === "tabs") return text(a.action);
  if (kind === "press") return text(a.key);
  if (kind === "select") return text(a.option) || (a.ref !== undefined ? `#${text(a.ref)}` : "");
  if (kind === "click" || kind === "type") return a.ref !== undefined ? `#${text(a.ref)}` : "";
  return "";
}

/** "opening example.com", "clicking “#12”": the card's title for a browser tool, in the app language. */
function BrowserCallLabel({ kind, args }: { kind: BrowserActionKind; args: Record<string, unknown> | null }) {
  const { t } = useT();
  const target = browserTarget(kind, args);
  return <>{isolate(t(actionKey(kind, target), marked({ target })), { target })}</>;
}

export function ToolCallCard({ toolCall, onApprove }: ToolCallCardProps) {
  const { t } = useT();
  const { tool, args, status, output } = toolCall;
  const browserCallKind = browserKind(tool);

  const isActive = status === "running";
  const isDone = status === "done";
  const isError = status === "error";

  const [expanded, setExpanded] = useState(false);
  const canExpand = output !== undefined || toolCall.liveOutput !== undefined;

  // 60-second countdown shown while awaiting approval. Resets whenever status
  // re-enters awaiting_approval; clears on unmount or status change. When the
  // counter reaches 0 we stop ticking — the agent loop auto-rejects via its
  // own timeout in registerApproval, and the next status update reflects it.
  const [approvalSecondsLeft, setApprovalSecondsLeft] = useState<number>(APPROVAL_TIMEOUT_SECONDS);
  useEffect(() => {
    if (status !== "awaiting_approval") {
      setApprovalSecondsLeft(APPROVAL_TIMEOUT_SECONDS);
      return;
    }
    setApprovalSecondsLeft(APPROVAL_TIMEOUT_SECONDS);
    const id = setInterval(() => {
      setApprovalSecondsLeft((s) => {
        if (s <= 1) {
          clearInterval(id);
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [status]);

  return (
    <div
      className={`overflow-hidden rounded-md border-l-2 transition-colors ${
        isActive
          ? "border-l-[var(--m-accent)] bg-[var(--m-accent-soft)]"
          : isError
          ? "border-l-[var(--m-danger)]/60 bg-[var(--m-surface)]"
          : "border-l-[var(--m-accent)]/35 bg-[var(--m-surface)] hover:bg-[var(--m-surface)]"
      }`}
    >
      <button
        type="button"
        aria-expanded={canExpand ? expanded : undefined}
        disabled={!canExpand}
        className={`flex w-full items-center gap-2 px-2.5 py-1 text-left bg-transparent border-0 ${canExpand ? "cursor-pointer" : "cursor-default"}`}
        onClick={() => setExpanded((v) => !v)}
      >
        <ToolGlyph tool={tool} />
        <span
          className={`text-[12px] tracking-tight ${browserCallKind ? "min-w-0 truncate first-letter:uppercase" : "shrink-0"} ${
            isActive ? "text-[var(--m-accent)]" : isDone ? "text-[var(--m-text-muted)]" : isError ? "text-[var(--m-danger)]" : "text-[var(--m-text-muted)]"
          }`}
          title={browserCallKind ? tool : undefined}
        >
          {browserCallKind ? <BrowserCallLabel kind={browserCallKind} args={args} /> : tool === "__plan__" ? t("approval.plan") : tool}
        </span>
        <span className="min-w-0 flex-1 truncate">
          {!browserCallKind && <ArgSummary tool={tool} args={args} />}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {isActive && (
            <span className="flex gap-1">
              {[0, 1, 2].map((i) => (
                <span
                  key={`dot-${i}`}
                  className="inline-block h-1 w-1 rounded-full bg-[var(--m-accent)]"
                  style={{ opacity: 1 - i * 0.3 }}
                />
              ))}
            </span>
          )}
          {isDone && (
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--m-accent)]/70" role="img" aria-label={t("approval.done")} />
          )}
          {isError && (
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--m-danger)]" role="img" aria-label={t("approval.failed")} />
          )}
          {toolCall.status === "awaiting_approval" && (
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--m-accent)] animate-pulse" role="img" aria-label={t("approval.waiting")} />
          )}
          {toolCall.status === "rejected" && (
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--m-danger)]/70" role="img" aria-label={t("approval.rejected")} />
          )}
          {canExpand && (
            <svg
              className="h-3 w-3 text-[var(--m-text-faint)] transition-transform duration-150"
              style={{ transform: expanded ? "rotate(180deg)" : "rotate(0deg)" }}
              fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
            </svg>
          )}
        </div>
      </button>

      {toolCall.status === "awaiting_approval" && toolCall.preview && (
        <DiffBlock diff={toolCall.preview.diff} text={tool !== "write_file" && tool !== "apply_patch"} />
      )}

      {toolCall.tool === "__plan__" && toolCall.status === "awaiting_approval" && (
        <div className="border-t border-[var(--m-border-subtle)] px-3 py-3 space-y-3">
          <p className="text-[12px] font-medium text-[var(--m-text-muted)] uppercase tracking-wider">{t("approval.agentPlan")}</p>
          <pre dir="auto" className="whitespace-pre-wrap rounded border border-[var(--m-border)] bg-[var(--m-surface)] px-3 py-2 text-[12px] text-[var(--m-text-muted)] font-sans leading-relaxed">
            {String(toolCall.args?.plan ?? "")}
          </pre>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onApprove?.(toolCall.callId, true); }}
              className="rounded-md border border-[var(--m-success)]/40 bg-[var(--m-success)]/10 px-4 py-1.5 text-[12px] text-[var(--m-success)] transition-colors hover:border-[var(--m-success)]/40 hover:bg-[var(--m-success)]/10"
            >
              {t("approval.execute")}
            </button>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onApprove?.(toolCall.callId, false); }}
              className="rounded-md border border-[var(--m-border)] px-4 py-1.5 text-[12px] text-[var(--m-text-muted)] transition-colors hover:border-[var(--m-danger)]/40 hover:text-[var(--m-danger)]"
            >
              {t("common.cancel")}
            </button>
          </div>
        </div>
      )}

      {toolCall.tool === "__plan__" && (toolCall.status === "done" || toolCall.status === "rejected") && (
        <div className="border-t border-[var(--m-border-subtle)] px-3 py-2">
          <p className="text-[12px] text-[var(--m-text-faint)]">
            {toolCall.status === "done" ? t("approval.planApproved") : t("approval.planCancelled")}
          </p>
        </div>
      )}

      {toolCall.status === "awaiting_approval" && toolCall.browserApproval && (
        <BrowserApprovalCard
          callId={toolCall.callId}
          approval={toolCall.browserApproval}
          secondsLeft={approvalSecondsLeft}
          onApprove={onApprove}
        />
      )}

      {toolCall.tool !== "__plan__" && toolCall.status === "awaiting_approval" && !toolCall.browserApproval && (
        <div className="border-t border-[var(--m-border-subtle)] px-3 py-2 flex items-center justify-between gap-2">
          <span className="text-[12px] text-[var(--m-accent)]">
            {approvalSecondsLeft > 0
              ? t("browser.agent.approval.timeLeft", { n: approvalSecondsLeft })
              : t("browser.agent.approval.timedOut")}
          </span>
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onApprove?.(toolCall.callId, false); }}
              className="rounded-md border border-[var(--m-border)] px-2 py-0.5 text-[12px] text-[var(--m-text-muted)] hover:text-[var(--m-danger)] hover:border-[var(--m-danger)]/40"
            >
              {t("approval.reject")}
            </button>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onApprove?.(toolCall.callId, true); }}
              className="rounded-md border border-[var(--m-accent)]/30 bg-[var(--m-accent)]/10 px-2 py-0.5 text-[12px] text-[var(--m-accent)] hover:bg-[var(--m-accent)]/20"
            >
              {t("approval.approve")}
            </button>
          </div>
        </div>
      )}

      {expanded && canExpand && toolCall.tool !== "__plan__" && (
        <div className="border-t border-[var(--m-border-subtle)] px-3 py-2 space-y-2">
          <div className="min-w-0">
            <p className="text-[12px] uppercase tracking-widest text-[var(--m-text-faint)] mb-1">{t("approval.input")}</p>
            <div className="max-h-[200px] overflow-auto">
              <pre dir="ltr" className="font-mono text-[12px] text-[var(--m-text-muted)] whitespace-pre-wrap break-all bg-[var(--m-bg)] rounded p-2">
                {JSON.stringify(args, null, 2)}
              </pre>
            </div>
          </div>
          {toolCall.liveOutput && toolCall.status === "running" && (
            <div className="min-w-0">
              <p className="text-[12px] uppercase tracking-widest text-[var(--m-text-faint)] mb-1">{t("approval.output")}</p>
              <div className="max-h-[200px] overflow-auto">
                <pre dir="ltr" className="font-mono text-[12px] text-[var(--m-accent)] whitespace-pre-wrap break-all bg-[var(--m-bg)] rounded p-2">
                  {toolCall.liveOutput}
                </pre>
              </div>
            </div>
          )}
          <div className="min-w-0">
            <p className="text-[12px] uppercase tracking-widest text-[var(--m-text-faint)] mb-1">{t("approval.output")}</p>
            <div className="max-h-[300px] overflow-auto">
              <pre dir="ltr" className="font-mono text-[12px] text-[var(--m-text-muted)] whitespace-pre-wrap break-all bg-[var(--m-bg)] rounded p-2">
                {output}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
