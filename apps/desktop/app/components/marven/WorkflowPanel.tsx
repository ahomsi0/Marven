"use client";

import { useMemo, useState } from "react";
import type { TFunction } from "i18next";
import type { AgentMessage, WorkspaceFile } from "@/types";
import i18n, { useT } from "@/lib/i18n";
import { isolate, marked } from "./browser/isolate";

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

function badgeClass(tone: TimelineItem["tone"]): string {
  if (tone === "running") return "border-[var(--m-cloud)]/40 bg-[var(--m-cloud)]/10 text-[var(--m-cloud)]";
  if (tone === "done") return "border-[var(--m-success)]/40 bg-[var(--m-success)]/10 text-[var(--m-success)]";
  if (tone === "warn") return "border-[var(--m-accent)]/40 bg-[var(--m-accent)]/10 text-[var(--m-accent)]";
  if (tone === "error") return "border-[var(--m-danger)]/40 bg-[var(--m-danger)]/10 text-[var(--m-danger)]";
  return "border-[var(--m-border)] bg-[var(--m-surface-2)] text-[var(--m-text-muted)]";
}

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
      <div className="flex items-center justify-between border-b border-[var(--m-border)] px-3 py-2">
        <div className="min-w-0">
          <div className="text-[12px] uppercase tracking-widest text-[var(--m-text-faint)]">{t("agent.menuWorkflow")}</div>
          <div className="truncate text-[12px] text-[var(--m-text)]">{workspaceRoot ? <bdi>{compactRoot(workspaceRoot)}</bdi> : t("panels.workflow.noWorkspace")}</div>
        </div>
        <button type="button" onClick={onClose} className="rounded p-1 text-[var(--m-text-muted)] hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)]" title={t("panels.workflow.close")}>
          <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
            <path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>

      <div className="grid grid-cols-5 border-b border-[var(--m-border-subtle)]">
        {(["scan", "timeline", "review", "release", "memory"] as const).map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`truncate px-1.5 py-2 text-[12px] capitalize transition-colors ${
              tab === key ? "bg-[var(--m-surface)] text-[var(--m-accent)]" : "text-[var(--m-text-muted)] hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)]"
            }`}
          >
            {t(`panels.workflow.tabs.${key}`)}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {!workspaceRoot ? (
          <p className="text-[12px] text-[var(--m-text-faint)]">{t("panels.workflow.openWorkspace")}</p>
        ) : (
          <>
            {error && (
              <div className="mb-3 rounded-md border border-[var(--m-danger)]/40 bg-[var(--m-danger)]/10 px-3 py-2 text-[12px] text-[var(--m-danger)]">
                {error}
              </div>
            )}

            {tab === "scan" && (
              <div className="space-y-3">
                <button type="button" onClick={runScan} disabled={loading !== null} className="w-full rounded-md border border-[var(--m-border)] bg-[var(--m-surface)] px-3 py-2 text-[12px] text-[var(--m-text)] hover:bg-[var(--m-surface-2)] disabled:opacity-50">
                  {loading === "scan" ? t("panels.workflow.scanning") : t("panels.workflow.scan")}
                </button>
                {scan && (
                  <div className="space-y-3 text-[12px]">
                    <Info label={t("panels.workflow.stack")} value={scan.stack.join(", ") || t("panels.workflow.notDetected")} />
                    <Info label={t("panels.workflow.packageManager")} value={scan.packageManager ?? t("panels.workflow.unknown")} />
                    <Info label={t("panels.workflow.version")} value={scan.version ?? t("panels.workflow.unknown")} />
                    <Section title={t("panels.workflow.verifyCommands")} items={scan.verificationCommands} />
                    <Section title={t("panels.workflow.entrypoints")} items={scan.entrypoints} onItemClick={onSelectFile} />
                    <Section title={t("panels.workflow.docsAndConfig")} items={scan.importantFiles} onItemClick={onSelectFile} />
                    <Section title={t("panels.workflow.recommendations")} items={scan.recommendations} />
                  </div>
                )}
                <div className="rounded-md border border-[var(--m-border)] bg-[var(--m-surface)] p-2">
                  <div className="mb-2 text-[12px] uppercase tracking-wider text-[var(--m-text-faint)]">{t("panels.workflow.docsExplorer")}</div>
                  {docs.length === 0 ? (
                    <p className="text-[12px] text-[var(--m-text-faint)]">{t("panels.workflow.noDocs")}</p>
                  ) : (
                    <div className="space-y-1">
                      {docs.map((file) => (
                        <button key={file.path} type="button" onClick={() => onSelectFile?.(file.path)} className="block w-full truncate rounded px-2 py-1 text-left text-[12px] text-[var(--m-text-muted)] hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)]">
                          <bdi>{file.path}</bdi>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {tab === "timeline" && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" onClick={runVerify} disabled={loading !== null} className="rounded-md border border-[var(--m-border)] bg-[var(--m-surface)] px-2 py-2 text-[12px] text-[var(--m-text)] hover:bg-[var(--m-surface-2)] disabled:opacity-50">
                    {loading === "verify" ? t("panels.workflow.verifying") : t("panels.workflow.verify")}
                  </button>
                  <button type="button" onClick={() => onRunAgentPrompt?.("Review the current workspace changes, identify bugs or risks first, then fix the highest-confidence issues and run verification.")} disabled={isRunning} className="rounded-md border border-[var(--m-border)] bg-[var(--m-surface)] px-2 py-2 text-[12px] text-[var(--m-text)] hover:bg-[var(--m-surface-2)] disabled:opacity-50">
                    {t("panels.workflow.reviewFix")}
                  </button>
                </div>
                {verifyOutput && (
                  <pre dir="ltr" className="max-h-48 overflow-auto whitespace-pre-wrap rounded-md border border-[var(--m-border)] bg-black/20 p-2 text-[12px] text-[var(--m-text-muted)]">
                    {verifyOutput.trim()}
                  </pre>
                )}
                <div className="space-y-2">
                  {timeline.length === 0 ? (
                    <p className="text-[12px] text-[var(--m-text-faint)]">{t("panels.workflow.noActivity")}</p>
                  ) : timeline.map((item) => (
                    <div key={item.id} className="rounded-md border border-[var(--m-border)] bg-[var(--m-surface)] p-2">
                      <div className="mb-1 flex items-center gap-2">
                        <span className={`rounded border px-1.5 py-0.5 text-[12px] ${badgeClass(item.tone)}`}>{t(`panels.workflow.tone.${item.tone}`)}</span>
                        <span className="truncate text-[12px] text-[var(--m-text)]">{item.label}</span>
                      </div>
                      <div className="break-words text-[12px] text-[var(--m-text-muted)]">{item.detail}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {tab === "review" && (
              <div className="space-y-3">
                <button type="button" onClick={runReview} disabled={loading !== null} className="w-full rounded-md border border-[var(--m-border)] bg-[var(--m-surface)] px-3 py-2 text-[12px] text-[var(--m-text)] hover:bg-[var(--m-surface-2)] disabled:opacity-50">
                  {loading === "review" ? t("panels.workflow.reviewing") : t("panels.workflow.review")}
                </button>
                {review && (
                  <div className="space-y-3">
                    <p className="text-[12px] text-[var(--m-text-muted)]">{review.summary}</p>
                    <Section title={t("panels.workflow.changedFiles")} items={review.changedFiles} onItemClick={onSelectFile} />
                    {review.findings.map((finding, i) => (
                      <div key={`${finding.title}-${i}`} className="rounded-md border border-[var(--m-border)] bg-[var(--m-surface)] p-2">
                        <div className={`mb-1 inline-flex rounded border px-1.5 py-0.5 text-[12px] ${finding.severity === "high" ? "border-[var(--m-danger)]/40 bg-[var(--m-danger)]/10 text-[var(--m-danger)]" : finding.severity === "medium" ? "border-[var(--m-accent)]/40 bg-[var(--m-accent)]/10 text-[var(--m-accent)]" : "border-[var(--m-border)] bg-[var(--m-surface-2)] text-[var(--m-text-muted)]"}`}>
                          {t(`panels.workflow.severity.${finding.severity}`)}
                        </div>
                        <div className="text-[12px] text-[var(--m-text)]">{finding.title}</div>
                        {finding.file && <div className="text-[12px] text-[var(--m-text-faint)]"><bdi>{finding.file}</bdi></div>}
                        <p className="mt-1 text-[12px] leading-relaxed text-[var(--m-text-muted)]">{finding.detail}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === "release" && (
              <div className="space-y-3">
                <button type="button" onClick={runRelease} disabled={loading !== null} className="w-full rounded-md border border-[var(--m-border)] bg-[var(--m-surface)] px-3 py-2 text-[12px] text-[var(--m-text)] hover:bg-[var(--m-surface-2)] disabled:opacity-50">
                  {loading === "release" ? t("panels.workflow.checking") : t("panels.workflow.checklist")}
                </button>
                {release && (
                  <div className="space-y-3">
                    <Info
                      label={t("panels.workflow.release")}
                      value={isolate(t("panels.workflow.releaseOn", marked({ tag: "", branch: "" })), {
                        tag: release.tag ?? t("panels.workflow.noTag"),
                        branch: release.branch || t("panels.workflow.unknownBranch"),
                      })}
                    />
                    {release.checklist.map((item) => (
                      <div key={item.label} className="rounded-md border border-[var(--m-border)] bg-[var(--m-surface)] p-2">
                        <div className="flex items-center gap-2">
                          <span className={item.done ? "text-[var(--m-success)]" : "text-[var(--m-accent)]"}>{item.done ? t("panels.workflow.ok") : "!"}</span>
                          <span className="text-[12px] text-[var(--m-text)]">{item.label}</span>
                        </div>
                        <div className="mt-1 break-words text-[12px] text-[var(--m-text-muted)]">{item.detail}</div>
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
                <div className="rounded-md border border-[var(--m-border)] bg-[var(--m-surface)] p-2">
                  <div className="mb-2 text-[12px] uppercase tracking-wider text-[var(--m-text-faint)]">{t("panels.workflow.projectMemory")}</div>
                  <textarea
                    value={memoryDraft}
                    onChange={(e) => setMemoryDraft(e.target.value)}
                    rows={4}
                    placeholder={t("panels.workflow.memoryPlaceholder")}
                    className="w-full resize-none rounded-md border border-[var(--m-border)] bg-[var(--m-bg)] px-2 py-2 text-[12px] text-[var(--m-text)] outline-none placeholder:text-[var(--m-text-faint)] focus:border-[var(--m-accent)]/50"
                  />
                  <button type="button" onClick={saveProjectMemory} disabled={!memoryDraft.trim() || loading !== null} className="mt-2 w-full rounded-md border border-[var(--m-border)] bg-[var(--m-surface-2)] px-3 py-2 text-[12px] text-[var(--m-text)] hover:border-[var(--m-accent)]/40 disabled:opacity-50">
                    {memorySaved ? t("common.saved") : t("panels.workflow.remember")}
                  </button>
                </div>
                <button type="button" onClick={() => onRunAgentPrompt?.("Create a task branch for the current issue, implement the change, verify it, summarize the diff, and prepare a commit message and PR description. Ask before committing or pushing.")} disabled={isRunning} className="w-full rounded-md border border-[var(--m-accent)]/40 bg-[var(--m-accent)]/10 px-3 py-2 text-[12px] text-[var(--m-accent)] hover:bg-[var(--m-accent)]/15 disabled:opacity-50">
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
    <div className="rounded-md border border-[var(--m-border)] bg-[var(--m-surface)] p-2">
      <div className="text-[12px] uppercase tracking-wider text-[var(--m-text-faint)]">{label}</div>
      <div className="mt-1 break-words text-[12px] text-[var(--m-text)]">{value}</div>
    </div>
  );
}

function Section({ title, items, onItemClick }: { title: string; items: string[]; onItemClick?: (item: string) => void }) {
  const { t } = useT();
  return (
    <div className="rounded-md border border-[var(--m-border)] bg-[var(--m-surface)] p-2">
      <div className="mb-1.5 text-[12px] uppercase tracking-wider text-[var(--m-text-faint)]">{title}</div>
      {items.length === 0 ? (
        <p className="text-[12px] text-[var(--m-text-faint)]">{t("panels.workflow.none")}</p>
      ) : (
        <div className="space-y-1">
          {items.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => onItemClick?.(item)}
              disabled={!onItemClick}
              className="block w-full truncate rounded px-1.5 py-0.5 text-left text-[12px] text-[var(--m-text-muted)] enabled:hover:bg-[var(--m-surface-2)] enabled:hover:text-[var(--m-text)] disabled:cursor-default"
            >
              <bdi>{item}</bdi>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

