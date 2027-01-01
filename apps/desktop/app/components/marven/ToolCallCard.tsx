"use client";

import { useState } from "react";
import type { ApprovalScope, BrowserActionKind, ToolCallState } from "@/types";
import { useT } from "@/lib/i18n";
import { hostOf } from "@/lib/inAppBrowser";
import { BrowserApprovalCard } from "./browser/BrowserApprovalCard";
import { actionKey } from "./browser/actionText";
import { isolate, marked } from "./browser/isolate";
import { Icon, type IconName } from "./Icons";
import { mainButton, quietButton } from "./settings/styles";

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
        <pre dir="ltr" className={`px-3.5 py-2.5 text-caption leading-5 font-mono select-text ${text ? "whitespace-pre-wrap [overflow-wrap:anywhere]" : ""}`}>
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
          className="h-8 w-full border-t border-[var(--m-border-subtle)] text-center text-ui text-[var(--m-text-muted)] transition-colors duration-150 hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)]"
        >
          {t("approval.showMore", { n: lines.length - COLLAPSE })}
        </button>
      )}
    </div>
  );
}

const TOOL_ICONS = {
  update_tasks: "list-checks",
  list_files: "folder",
  read_file: "file-text",
  write_file: "pencil-simple",
  apply_patch: "pencil-simple",
  run_command: "terminal-window",
  search_files: "magnifying-glass",
  search_codebase: "magnifying-glass",
  web_search: "globe",
  fetch_url: "globe",
  remember: "bookmark-simple",
  git_diff: "git-diff",
  git_commit: "git-commit",
  git_status: "git-branch",
  git_log: "git-branch",
  git_branch: "git-branch",
  git_checkout: "git-branch",
} satisfies Record<string, IconName>;

/** One of Marven's own steps, which have a name in plain words; connectors' tools keep theirs. */
function isOwnStep(tool: string): tool is keyof typeof TOOL_ICONS {
  return Object.hasOwn(TOOL_ICONS, tool);
}

function toolIcon(tool: string): IconName {
  if (isOwnStep(tool)) return TOOL_ICONS[tool];
  if (tool === "__plan__") return "list-checks";
  if (tool.startsWith("browser_")) return "globe";
  return "wrench";
}

interface ToolCallCardProps {
  toolCall: ToolCallState;
  onApprove?: (callId: string, accept: boolean, scope?: ApprovalScope) => void;
}

function basename(p: string): string {
  return p.split("/").filter(Boolean).pop() ?? p;
}

/** What a call works on, in a few words; `full` is its tooltip. */
function callTarget(tool: string, args: Record<string, unknown> | null): { shown: string; full: string } | null {
  if (!args) return null;
  const text = (v: unknown) => String(v ?? "");
  if (tool === "read_file" || tool === "write_file" || tool === "list_files") {
    return { shown: basename(text(args.path)), full: text(args.path) };
  }
  if (tool === "run_command") return { shown: text(args.command), full: text(args.command) };
  if (tool === "search_files" || tool === "web_search") return { shown: `"${text(args.query)}"`, full: text(args.query) };
  if (tool === "fetch_url") return { shown: text(args.url).replace(/^https?:\/\//, "").split("/")[0], full: text(args.url) };
  if (tool.startsWith("git_")) {
    const about = text(args.message ?? args.target ?? args.name ?? args.path);
    return { shown: about, full: about };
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

const STATUS: Partial<Record<ToolCallState["status"], { icon: IconName; label: "approval.done" | "approval.failed" | "approval.rejected" | "approval.waiting" | "panels.agent.taskNow"; className: string }>> = {
  running: { icon: "circle-notch", label: "panels.agent.taskNow", className: "animate-spin text-[var(--m-accent)] [animation-duration:1.6s]" },
  done: { icon: "check", label: "approval.done", className: "text-[var(--m-text-faint)]" },
  error: { icon: "warning-circle", label: "approval.failed", className: "text-[var(--m-danger)]" },
  rejected: { icon: "prohibit", label: "approval.rejected", className: "text-[var(--m-text-faint)]" },
  awaiting_approval: { icon: "hourglass", label: "approval.waiting", className: "text-[var(--m-warn)]" },
};

/** One step of the agent: a quiet line, or a card while it waits for your answer. */
export function ToolCallCard({ toolCall, onApprove }: ToolCallCardProps) {
  const { t } = useT();
  const { callId, tool, args, status, output, liveOutput } = toolCall;
  const browserCallKind = browserKind(tool);
  const isPlan = tool === "__plan__";
  const isWaiting = status === "awaiting_approval";
  const isError = status === "error";
  const target = browserCallKind || isPlan ? null : callTarget(tool, args);
  const mark = STATUS[status];

  const [expanded, setExpanded] = useState(false);
  const canExpand = !isPlan && (output !== undefined || liveOutput !== undefined);
  const answer = (accept: boolean, scope?: ApprovalScope) => (e: React.MouseEvent) => {
    e.stopPropagation();
    onApprove?.(callId, accept, scope);
  };

  return (
    <div className={isWaiting ? "mx-2 my-1.5 overflow-hidden rounded-xl border border-[var(--m-border)] bg-[var(--m-surface)]" : ""}>
      <button
        type="button"
        aria-expanded={canExpand ? expanded : undefined}
        disabled={!canExpand}
        className={`group/step flex min-h-8 w-full items-center gap-2.5 text-start text-ui transition-colors duration-150 ${
          isWaiting ? "px-3.5 py-2" : "rounded-md px-2 py-1"
        } ${canExpand ? "hover:bg-[var(--m-surface-2)]" : "cursor-default"}`}
        onClick={() => setExpanded((v) => !v)}
      >
        <Icon name={toolIcon(tool)} className={isError ? "text-[var(--m-danger)]" : "text-[var(--m-text-muted)]"} />
        <span
          className={`${browserCallKind ? "min-w-0 flex-1 truncate first-letter:uppercase" : "max-w-[60%] shrink-0 truncate"} ${isWaiting ? "font-medium" : ""} ${
            isError ? "text-[var(--m-danger)]" : "text-[var(--m-text)]"
          }`}
          title={isPlan ? undefined : tool}
        >
          {browserCallKind ? <BrowserCallLabel kind={browserCallKind} args={args} /> : isPlan ? t("approval.agentPlan") : isOwnStep(tool) ? t(`approval.step.${tool}`) : tool}
        </span>
        {!browserCallKind && (
          <span className={`min-w-0 flex-1 truncate text-caption text-[var(--m-text-muted)] ${isPlan ? "" : "font-mono"}`} title={target?.full || undefined}>
            {isPlan
              ? status === "done" ? t("approval.planApproved") : status === "rejected" ? t("approval.planCancelled") : null
              : target && <bdi>{target.shown}</bdi>}
          </span>
        )}
        {toolCall.blocked && <span className="shrink-0 text-caption text-[var(--m-warn)]">{t("agent.access.readOnly")}</span>}
        {mark && (
          <span role="img" aria-label={t(mark.label)} title={t(mark.label)} className="shrink-0">
            <Icon name={mark.icon} className={mark.className} />
          </span>
        )}
        {canExpand && (
          <Icon
            name="caret-down"
            className={`h-3.5 w-3.5 text-[var(--m-text-faint)] transition duration-150 group-hover/step:text-[var(--m-text)] ${expanded ? "rotate-180" : ""}`}
          />
        )}
      </button>

      {isWaiting && toolCall.preview && (
        <DiffBlock diff={toolCall.preview.diff} text={tool !== "write_file" && tool !== "apply_patch"} />
      )}

      {isWaiting && isPlan && (
        <pre dir="auto" className="max-h-[60vh] overflow-y-auto border-t border-[var(--m-border-subtle)] px-3.5 py-3 font-sans text-body whitespace-pre-wrap text-[var(--m-text)] [overflow-wrap:anywhere]">
          {String(args?.plan ?? "")}
        </pre>
      )}

      {isWaiting && toolCall.browserApproval && (
        <BrowserApprovalCard
          callId={callId}
          approval={toolCall.browserApproval}
          onApprove={onApprove}
        />
      )}

      {isWaiting && !toolCall.browserApproval && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--m-border-subtle)] px-3.5 py-2.5">
          <span className="text-ui text-[var(--m-text-muted)]">{t("approval.waiting")}</span>
          <div className="ms-auto flex flex-wrap justify-end gap-2 whitespace-nowrap">
            <button type="button" onClick={answer(false)} className={quietButton}>
              {t(isPlan ? "common.cancel" : "approval.reject")}
            </button>
            {tool === "run_command" && (
              <button type="button" title={t("approval.approveRunHint")} onClick={answer(true, "run")} className={quietButton}>
                {t("approval.approveRun")}
              </button>
            )}
            <button type="button" onClick={answer(true)} className={mainButton}>
              {t(isPlan ? "approval.execute" : "approval.approve")}
            </button>
          </div>
        </div>
      )}

      {expanded && canExpand && (
        <div className={`space-y-3 pt-1 pb-3 pe-2 ${isWaiting ? "ps-3.5" : "ps-[34px]"}`}>
          <Details label={t("approval.input")} text={JSON.stringify(args, null, 2)} />
          {liveOutput && status === "running" && <Details label={t("approval.output")} text={liveOutput} />}
          {output !== undefined && <Details label={t("approval.output")} text={output} />}
        </div>
      )}
    </div>
  );
}

function Details({ label, text }: { label: string; text: string }) {
  return (
    <div className="min-w-0">
      <p className="mb-1 text-caption font-medium text-[var(--m-text-faint)]">{label}</p>
      <pre dir="ltr" className="max-h-[300px] overflow-auto rounded-lg bg-[var(--m-surface)] px-3 py-2.5 font-mono text-caption break-all whitespace-pre-wrap text-[var(--m-text-muted)] select-text">
        {text}
      </pre>
    </div>
  );
}
