"use client";

import { useId, useMemo, useState } from "react";
import type { TFunction } from "i18next";
import type { AgentMessage, WorkspaceFile } from "@/types";
import i18n, { useT } from "@/lib/i18n";
import { isolate, marked } from "./browser/isolate";
import { IconButton } from "./IconButton";
import { Icon } from "./Icons";
import { inputClass, mainButton, quietButton } from "./settings/styles";

type TabKey = "scan" | "timeline" | "review" | "release" | "memory";

interface ProjectScan {
  name: string;
  version: string | null;
  packageManager: string | null;
  stack: string[];
  scripts: Record<string, string>;
  verificationCommands: string[];
  entrypoints: string[];
  importantFiles: string[];
  envFiles: string[];
  recommendations: string[];
  scannedAt: string;
}

interface ReviewFinding {
  severity: "high" | "medium" | "low";
  title: string;
  detail: string;
  file?: string;
}

interface ReviewResult {
  status: string;
  diffStat: string;
  changedFiles: string[];
  findings: ReviewFinding[];
  summary: string;
}

interface ReleaseChecklist {
  version: string | null;
  tag: string | null;
  branch: string;
  latestTag: string;
  suggestedCommands: string[];
  artifacts: string[];
  checklist: Array<{ label: string; done: boolean; detail: string }>;
}

interface TimelineItem {
  id: string;
  label: string;
  detail: string;
  tone: "neutral" | "running" | "done" | "warn" | "error";
}

interface WorkflowPanelProps {
  workspaceRoot: string | null;
  files: WorkspaceFile[];
  messages: AgentMessage[];
  isRunning: boolean;
  onRunAgentPrompt?: (prompt: string) => void;
  onSelectFile?: (path: string) => void;
  onClose: () => void;
}

function compactRoot(root: string): string {
  const parts = root.split(/[\\/]/).filter(Boolean);
  return parts.slice(-2).join("/");
}

function buildTimeline(messages: AgentMessage[], isRunning: boolean, t: TFunction): TimelineItem[] {
  const items: TimelineItem[] = [];
  const lastUser = [...messages].reverse().find((msg) => msg.role === "user");
  if (lastUser) {
    items.push({
      id: `${lastUser.id}-prompt`,
      label: t("panels.workflow.prompt"),
      detail: lastUser.content.slice(0, 120),
      tone: "neutral",
    });
  }

  for (const msg of messages.slice(-8)) {
    for (const call of msg.toolCalls ?? []) {
      const statusTone: TimelineItem["tone"] =
        call.status === "running" ? "running" :
        call.status === "done" ? "done" :
        call.status === "error" || call.status === "rejected" ? "error" :
        call.status === "awaiting_approval" ? "warn" :
        "neutral";
      items.push({
        id: call.callId,
        label: call.tool,
        detail: summarizeArgs(call.args),
        tone: statusTone,
      });
    }
  }

  if (isRunning && items.length === 0) {
    items.push({ id: "running", label: t("panels.workflow.agent"), detail: t("panels.workflow.preparing"), tone: "running" });
  }
  return items.slice(-12);
}

function summarizeArgs(args: Record<string, unknown>): string {
  const path = typeof args.path === "string" ? args.path : typeof args.file === "string" ? args.file : "";
  const command = typeof args.command === "string" ? args.command : "";
  const query = typeof args.query === "string" ? args.query : "";
  return path || command || query || JSON.stringify(args).slice(0, 100);
}

const TONE: Record<TimelineItem["tone"], string> = {
  running: "bg-[var(--m-accent-soft)] text-[var(--m-accent)]",
  done: "bg-[var(--m-success)]/10 text-[var(--m-success)]",
  warn: "bg-[var(--m-warn)]/10 text-[var(--m-warn)]",
  error: "bg-[var(--m-danger)]/10 text-[var(--m-danger)]",
  neutral: "bg-[var(--m-surface-3)] text-[var(--m-text-muted)]",
};
const SEVERITY = { high: TONE.error, medium: TONE.warn, low: TONE.neutral };

const BADGE = "shrink-0 rounded-md px-1.5 py-0.5 text-caption font-medium";
const CARD = "rounded-xl bg-[var(--m-surface-2)] p-3";
const MAIN_BUTTON = `w-full ${mainButton}`;
const SECOND_BUTTON = `w-full ${quietButton}`;
const LABEL = "text-caption font-medium text-[var(--m-text-faint)]";

export function WorkflowPanel({
  workspaceRoot,
  files,
  messages,
  isRunning,
  onRunAgentPrompt,
  onSelectFile,
  onClose,
}: WorkflowPanelProps) {
  const { t } = useT();
  const [tab, setTab] = useState<TabKey>("scan");
  const [scan, setScan] = useState<ProjectScan | null>(null);
  const [review, setReview] = useState<ReviewResult | null>(null);
  const [release, setRelease] = useState<ReleaseChecklist | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [verifyOutput, setVerifyOutput] = useState("");
  const [memoryDraft, setMemoryDraft] = useState("");
  const memoryId = useId();
  const [memorySaved, setMemorySaved] = useState(false);
  const timeline = useMemo(() => buildTimeline(messages, isRunning, t), [messages, isRunning, t]);
  const docs = useMemo(
    () => files.filter((file) => /\.(md|mdx|txt|rst)$/i.test(file.path)).slice(0, 24),
    [files],
  );

  async function postJson<T>(url: string, payload: Record<string, unknown>, label: "scan" | "review" | "release" | "memory"): Promise<T | null> {
    if (!workspaceRoot) return null;
    setLoading(label);
    setError(null);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error ?? i18n.t(`panels.workflow.failed.${label}`));
      return data as T;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      setLoading(null);
    }
  }

  async function runScan() {
    const data = await postJson<ProjectScan>("/api/workspace/scan", { workspaceRoot }, "scan");
    if (data) setScan(data);
  }

  async function runReview() {
    const data = await postJson<ReviewResult>("/api/workspace/review", { workspaceRoot }, "review");
    if (data) setReview(data);
  }

  async function runRelease() {
    const data = await postJson<ReleaseChecklist>("/api/workspace/release-checklist", { workspaceRoot }, "release");
    if (data) setRelease(data);
  }

  async function runVerify() {
    if (!workspaceRoot) return;
    setLoading("verify");
    setError(null);
    setVerifyOutput("");
    try {
      const res = await fetch("/api/agent/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceRoot }),
      });
      if (!res.ok || !res.body) throw new Error(await res.text().catch(() => i18n.t("panels.workflow.failed.verify")));
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buffer = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += dec.decode(value, { stream: true });
        const parts = buffer.split("\n\n");
        buffer = parts.pop() ?? "";
        for (const part of parts) {
          const event = part.split("\n").find((line) => line.startsWith("event: "))?.slice(7);
          const data = part.split("\n").find((line) => line.startsWith("data: "))?.slice(6);
          if (!event || !data) continue;
          const parsed = JSON.parse(data) as { delta?: string; chunk?: string; output?: string; message?: string };
          if (event === "text_delta") setVerifyOutput((prev) => prev + (parsed.delta ?? ""));
          if (event === "tool_progress") setVerifyOutput((prev) => prev + (parsed.chunk ?? ""));
          if (event === "tool_result") setVerifyOutput((prev) => `${prev}\n${parsed.output ?? ""}\n`);
          if (event === "error") throw new Error(parsed.message ?? i18n.t("panels.workflow.failed.verify"));
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(null);
    }
  }

  async function saveProjectMemory() {
    const content = memoryDraft.trim();
    if (!content || !workspaceRoot) return;
    const data = await postJson<{ ok: boolean }>("/api/memory", { workspaceRoot, scope: "project", content }, "memory");
    if (data?.ok) {
      setMemoryDraft("");
      setMemorySaved(true);
      window.setTimeout(() => setMemorySaved(false), 1800);
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--m-bg)]">
      <div className="flex shrink-0 items-start justify-between gap-2 py-2.5 ps-4 pe-2">
        <div className="min-w-0">
          <div className="truncate text-title font-semibold text-[var(--m-text)]">{t("agent.menuWorkflow")}</div>
          <div className="truncate text-caption text-[var(--m-text-faint)]">{workspaceRoot ? <bdi>{compactRoot(workspaceRoot)}</bdi> : t("panels.workflow.noWorkspace")}</div>
        </div>
        <IconButton icon="x" label={t("panels.workflow.close")} onClick={onClose} />
      </div>

      <div className="flex shrink-0 flex-wrap gap-0.5 border-b border-[var(--m-border-subtle)] px-2.5 pb-2">
        {(["scan", "timeline", "review", "release", "memory"] as const).map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={tab === key}
            onClick={() => setTab(key)}
            className={`h-7 rounded-md px-2 text-ui capitalize transition-colors duration-150 ${
              tab === key ? "bg-[var(--m-surface-3)] font-medium text-[var(--m-text)]" : "text-[var(--m-text-muted)] hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)]"
            }`}
          >
            {t(`panels.workflow.tabs.${key}`)}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {!workspaceRoot ? (
          <p className="text-ui text-[var(--m-text-muted)]">{t("panels.workflow.openWorkspace")}</p>
        ) : (
          <>
            {error && (
              <div className="mb-3 flex items-start gap-2 rounded-xl bg-[var(--m-danger)]/10 px-3 py-2.5 text-ui text-[var(--m-text)]">
                <Icon name="warning-circle" className="mt-px text-[var(--m-danger)]" />
                <p dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{error}</p>
              </div>
            )}

            {tab === "scan" && (
              <div className="space-y-4">
                <button type="button" onClick={runScan} disabled={loading !== null} className={MAIN_BUTTON}>
                  {loading === "scan" ? t("panels.workflow.scanning") : t("panels.workflow.scan")}
                </button>
                {scan && (
                  <div className="space-y-4">
                    <Info label={t("panels.workflow.stack")} value={scan.stack.join(", ") || t("panels.workflow.notDetected")} />
                    <Info label={t("panels.workflow.packageManager")} value={scan.packageManager ?? t("panels.workflow.unknown")} />
                    <Info label={t("panels.workflow.version")} value={scan.version ?? t("panels.workflow.unknown")} />
                    <Section title={t("panels.workflow.verifyCommands")} items={scan.verificationCommands} />
                    <Section title={t("panels.workflow.entrypoints")} items={scan.entrypoints} onItemClick={onSelectFile} />
                    <Section title={t("panels.workflow.docsAndConfig")} items={scan.importantFiles} onItemClick={onSelectFile} />
                    <Section title={t("panels.workflow.recommendations")} items={scan.recommendations} />
                  </div>
                )}
                <div>
                  <div className={`mb-1 ${LABEL}`}>{t("panels.workflow.docsExplorer")}</div>
                  {docs.length === 0 ? (
                    <p className="text-ui text-[var(--m-text-muted)]">{t("panels.workflow.noDocs")}</p>
                  ) : (
                    <div className="-mx-2">
                      {docs.map((file) => (
                        <button key={file.path} type="button" onClick={() => onSelectFile?.(file.path)} className="flex h-7 w-full items-center gap-2 rounded-md px-2 text-start text-ui text-[var(--m-text)] transition-colors duration-150 hover:bg-[var(--m-surface-2)]">
                          <Icon name="file-text" className="h-3.5 w-3.5 text-[var(--m-text-muted)]" />
                          <span className="truncate"><bdi>{file.path}</bdi></span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {tab === "timeline" && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" onClick={runVerify} disabled={loading !== null} className={SECOND_BUTTON}>
                    {loading === "verify" ? t("panels.workflow.verifying") : t("panels.workflow.verify")}
                  </button>
                  <button type="button" onClick={() => onRunAgentPrompt?.("Review the current workspace changes, identify bugs or risks first, then fix the highest-confidence issues and run verification.")} disabled={isRunning} className={SECOND_BUTTON}>
                    {t("panels.workflow.reviewFix")}
                  </button>
                </div>
                {verifyOutput && (
                  <pre dir="ltr" className="max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-[var(--m-surface)] p-3 font-mono text-caption text-[var(--m-text-muted)]">
                    {verifyOutput.trim()}
                  </pre>
                )}
                <div className="space-y-2">
                  {timeline.length === 0 ? (
                    <p className="text-ui text-[var(--m-text-muted)]">{t("panels.workflow.noActivity")}</p>
                  ) : timeline.map((item) => (
                    <div key={item.id} className={CARD}>
                      <div className="mb-1 flex items-center gap-2">
                        <span className={`${BADGE} ${TONE[item.tone]}`}>{t(`panels.workflow.tone.${item.tone}`)}</span>
                        <span className="truncate text-ui font-medium text-[var(--m-text)]">{item.label}</span>
                      </div>
                      <div className="text-caption text-[var(--m-text-muted)] [overflow-wrap:anywhere]">{item.detail}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {tab === "review" && (
              <div className="space-y-4">
                <button type="button" onClick={runReview} disabled={loading !== null} className={MAIN_BUTTON}>
                  {loading === "review" ? t("panels.workflow.reviewing") : t("panels.workflow.review")}
                </button>
                {review && (
                  <div className="space-y-4">
                    <p className="text-ui text-[var(--m-text)]">{review.summary}</p>
                    <Section title={t("panels.workflow.changedFiles")} items={review.changedFiles} onItemClick={onSelectFile} />
                    {review.findings.map((finding, i) => (
                      <div key={`${finding.title}-${i}`} className={CARD}>
                        <div className={`mb-1.5 inline-flex ${BADGE} ${SEVERITY[finding.severity]}`}>
                          {t(`panels.workflow.severity.${finding.severity}`)}
                        </div>
                        <div className="text-ui font-medium text-[var(--m-text)]">{finding.title}</div>
                        {finding.file && <div className="break-words text-caption text-[var(--m-text-faint)]"><bdi>{finding.file}</bdi></div>}
                        <p className="mt-1 text-ui text-[var(--m-text-muted)]">{finding.detail}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === "release" && (
              <div className="space-y-4">
                <button type="button" onClick={runRelease} disabled={loading !== null} className={MAIN_BUTTON}>
                  {loading === "release" ? t("panels.workflow.checking") : t("panels.workflow.checklist")}
                </button>
                {release && (
                  <div className="space-y-4">
                    <Info
                      label={t("panels.workflow.release")}
                      value={isolate(t("panels.workflow.releaseOn", marked({ tag: "", branch: "" })), {
                        tag: release.tag ?? t("panels.workflow.noTag"),
                        branch: release.branch || t("panels.workflow.unknownBranch"),
                      })}
                    />
                    {release.checklist.map((item) => (
                      <div key={item.label} className="flex items-start gap-2.5">
                        <span role="img" aria-label={t(item.done ? "panels.workflow.ok" : "panels.agent.taskTodo")}>
                          <Icon name={item.done ? "check-circle-fill" : "warning-circle"} className={`mt-px ${item.done ? "text-[var(--m-success)]" : "text-[var(--m-warn)]"}`} />
                        </span>
                        <div className="min-w-0">
                          <div className="text-ui text-[var(--m-text)]">{item.label}</div>
                          <div className="break-words text-caption text-[var(--m-text-muted)]">{item.detail}</div>
                        </div>
                      </div>
                    ))}
                    <Section title={t("panels.workflow.suggestedChecks")} items={release.suggestedCommands} />
                    <Section title={t("panels.workflow.artifacts")} items={release.artifacts} />
                  </div>
                )}
              </div>
            )}

            {tab === "memory" && (
              <div className="space-y-4">
                <div>
                  <label htmlFor={memoryId} className={`mb-1.5 block ${LABEL}`}>{t("panels.workflow.projectMemory")}</label>
                  <textarea
                    id={memoryId}
                    value={memoryDraft}
                    onChange={(e) => setMemoryDraft(e.target.value)}
                    rows={4}
                    placeholder={t("panels.workflow.memoryPlaceholder")}
                    className={`resize-none ${inputClass}`}
                  />
                  <button type="button" onClick={saveProjectMemory} disabled={!memoryDraft.trim() || loading !== null} className={`mt-2 ${SECOND_BUTTON}`}>
                    {memorySaved ? t("common.saved") : t("panels.workflow.remember")}
                  </button>
                </div>
                <button type="button" onClick={() => onRunAgentPrompt?.("Create a task branch for the current issue, implement the change, verify it, summarize the diff, and prepare a commit message and PR description. Ask before committing or pushing.")} disabled={isRunning} className={MAIN_BUTTON}>
                  {t("panels.workflow.issueToPr")}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function Info({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <div className={LABEL}>{label}</div>
      <div className="mt-0.5 break-words text-ui text-[var(--m-text)]">{value}</div>
    </div>
  );
}

function Section({ title, items, onItemClick }: { title: string; items: string[]; onItemClick?: (item: string) => void }) {
  const { t } = useT();
  return (
    <div>
      <div className={`mb-0.5 ${LABEL}`}>{title}</div>
      {items.length === 0 ? (
        <p className="text-ui text-[var(--m-text-muted)]">{t("panels.workflow.none")}</p>
      ) : (
        <div className="-mx-2">
          {items.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => onItemClick?.(item)}
              disabled={!onItemClick}
              className={`block min-h-7 w-full rounded-md px-2 py-1 text-start text-ui text-[var(--m-text)] transition-colors duration-150 enabled:hover:bg-[var(--m-surface-2)] disabled:cursor-default ${onItemClick ? "truncate" : "break-words"}`}
            >
              <bdi>{item}</bdi>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

