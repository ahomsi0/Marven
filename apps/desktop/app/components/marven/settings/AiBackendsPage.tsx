"use client";

import { useEffect, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { BoltIcon, SparkleIcon, CubeIcon, CloudIcon, HexagonIcon } from "../Icons";
import { useT } from "@/lib/i18n";
import type { ProviderId } from "./types";

interface AiBackendsPageProps {
  enabledProviders: Record<ProviderId, boolean>;
  setEnabledProviders: Dispatch<SetStateAction<Record<ProviderId, boolean>>>;
  lmStudioUrl: string;
  setLmStudioUrl: Dispatch<SetStateAction<string>>;
  llamaServerUrl: string;
  setLlamaServerUrl: Dispatch<SetStateAction<string>>;
  // Last saved URLs, restored when an invalid URL is entered.
  persistedLmStudioUrlRef: MutableRefObject<string>;
  persistedLlamaServerUrlRef: MutableRefObject<string>;
  saveBackendSettings: (patch: Record<string, unknown>) => Promise<void>;
}

export function AiBackendsPage({
  enabledProviders,
  setEnabledProviders,
  lmStudioUrl,
  setLmStudioUrl,
  llamaServerUrl,
  setLlamaServerUrl,
  persistedLmStudioUrlRef,
  persistedLlamaServerUrlRef,
  saveBackendSettings,
}: AiBackendsPageProps) {
  const { t: tr } = useT();
  const [backendStatus, setBackendStatus] = useState<Record<string, "live" | "down" | "checking">>({
    ollama: "checking", lmstudio: "checking", llamaserver: "checking",
  });
  const [urlError, setUrlError] = useState<string | null>(null);
  // Claude Code: checked only while it's turned on, since the check runs `claude auth status`.
  const [claudeCodeState, setClaudeCodeState] = useState<"checking" | "ready" | "signedOut" | "missing">("checking");
  useEffect(() => {
    if (!enabledProviders.claudecode) return;
    const controller = new AbortController();
    setClaudeCodeState("checking");
    fetch("/api/models?provider=claudecode", { signal: controller.signal })
      .then((res) => res.json())
      .then((data: { models?: unknown[]; reason?: string }) => {
        if (data.models && data.models.length > 0) setClaudeCodeState("ready");
        else setClaudeCodeState(data.reason === "missing" ? "missing" : "signedOut");
      })
      .catch((err) => {
        if ((err as Error).name !== "AbortError") setClaudeCodeState("signedOut");
      });
    return () => controller.abort();
  }, [enabledProviders.claudecode]);

  useEffect(() => {
    const controller = new AbortController();
    const localProviders = ["ollama", "lmstudio", "llamaserver"] as const;
    localProviders.forEach((p) =>
      setBackendStatus((prev) => ({ ...prev, [p]: "checking" }))
    );
    Promise.all(
      localProviders.map(async (p) => {
        try {
          const res = await fetch(`/api/models?provider=${p}`, {
            signal: controller.signal,
          });
          const data = await res.json();
          setBackendStatus((prev) => ({
            ...prev,
            [p]: data.models && data.models.length > 0 ? "live" : "down",
          }));
        } catch (err) {
          if ((err as Error).name !== "AbortError") {
            setBackendStatus((prev) => ({ ...prev, [p]: "down" }));
          }
        }
      })
    );
    return () => controller.abort();
  }, []);

  return (
    <div className="flex flex-col gap-0">
      {/* Cloud providers */}
      <div className="mb-2 px-1 pt-1">
        <span className="inline-flex items-center gap-1.5 rounded-md bg-[var(--m-cloud-soft)] px-2 py-0.5 text-[12px] font-bold uppercase tracking-widest text-[var(--m-cloud)]">
          <CloudIcon className="h-3 w-3" />
          {tr("settings.backends.cloud")}
        </span>
      </div>
      {([
        { id: "groq",       label: "Groq",       icon: <BoltIcon className="h-4 w-4" />,    models: 5, badge: "cloud" },
        { id: "openai",     label: "OpenAI",     icon: <span className="text-base">◈</span>, models: 4, badge: "cloud" },
        { id: "anthropic",  label: "Anthropic",  icon: <SparkleIcon className="h-4 w-4" />, models: 3, badge: "cloud" },
        { id: "nim",        label: "NIM",        icon: <span className="text-base">◈</span>, models: 5, badge: "cloud" },
        { id: "openrouter", label: "OpenRouter", icon: <span className="text-base">◉</span>, models: 5, badge: "cloud" },
      ] as const).map(({ id, label, icon, models, badge }) => (
        <div
          key={id}
          className="flex items-center gap-3 border-b border-[var(--m-border-subtle)] py-2.5"
        >
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--m-surface-raised)] text-base">
            {icon}
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-[12px] font-semibold text-[var(--m-text)]">{label}</span>
              <span className="rounded px-1.5 py-px text-[12px] font-bold uppercase tracking-widest bg-[var(--m-cloud-soft)] text-[var(--m-cloud)]">
                {tr(`settings.backends.${badge}`)}
              </span>
            </div>
            <div className="text-[12px] text-[var(--m-text-faint)]">{tr("settings.backends.models", { count: models })}</div>
          </div>
          <button
            type="button"
            onClick={async () => {
              const next = { ...enabledProviders, [id]: !enabledProviders[id] };
              setEnabledProviders(next);
              await saveBackendSettings({ enabledProviders: next });
            }}
            className={`relative h-[17px] w-[32px] shrink-0 rounded-full transition-colors ${
              enabledProviders[id] ? "bg-[var(--m-accent)]" : "bg-[var(--m-border)]"
            }`}
            role="switch"
            aria-checked={enabledProviders[id]}
            aria-label={label}
          >
            <span
              className={`absolute top-[2px] h-[13px] w-[13px] rounded-full bg-white transition-all ${
                enabledProviders[id] ? "start-[17px]" : "start-[2px]"
              }`}
            />
          </button>
        </div>
      ))}

      {/* The user's own Claude Code (opt-in) */}
      <div className="flex flex-col gap-1 border-b border-[var(--m-border-subtle)] py-2.5">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--m-surface-raised)] text-base">
            <SparkleIcon className="h-4 w-4" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-[12px] font-semibold text-[var(--m-text)]">{tr("settings.backends.claudeCode")}</span>
              <span className="rounded px-1.5 py-px text-[12px] font-bold uppercase tracking-widest bg-[var(--m-cloud-soft)] text-[var(--m-cloud)]">
                {tr("settings.backends.cloud")}
              </span>
            </div>
            {enabledProviders.claudecode && (
              <div className="mt-0.5 text-[12px] text-[var(--m-text-faint)]">
                {claudeCodeState === "checking"
                  ? tr("settings.backends.checking")
                  : claudeCodeState === "ready"
                    ? tr("settings.backends.claudeCodeReady")
                    : claudeCodeState === "missing"
                      ? tr("settings.backends.claudeCodeMissing")
                      : tr("settings.backends.claudeCodeSignedOut")}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={async () => {
              const next = { ...enabledProviders, claudecode: !enabledProviders.claudecode };
              setEnabledProviders(next);
              await saveBackendSettings({ enabledProviders: next });
            }}
            className={`relative h-[17px] w-[32px] shrink-0 rounded-full transition-colors ${
              enabledProviders.claudecode ? "bg-[var(--m-accent)]" : "bg-[var(--m-border)]"
            }`}
            aria-label={enabledProviders.claudecode ? "Disable Claude Code" : "Enable Claude Code"}
          >
            <span
              className={`absolute top-[2px] h-[13px] w-[13px] rounded-full bg-white transition-all ${
                enabledProviders.claudecode ? "start-[17px]" : "start-[2px]"
              }`}
            />
          </button>
        </div>
        <p className="ps-11 text-[12px] leading-snug text-[var(--m-text-faint)]">{tr("settings.backends.claudeCodeHint")}</p>
      </div>

      {/* Local backends */}
      <div className="mb-2 mt-5 px-1">
        <span className="inline-flex items-center gap-1.5 rounded-md bg-[var(--m-local-soft)] px-2 py-0.5 text-[12px] font-bold uppercase tracking-widest text-[var(--m-local)]">
          <HexagonIcon className="h-3 w-3" />
          {tr("settings.backends.local")}
        </span>
      </div>
      {([
        { id: "ollama",      label: "Ollama",       icon: <CubeIcon className="h-4 w-4" />,    badge: "local", hasUrl: false },
        { id: "lmstudio",    label: "LM Studio",    icon: <span className="text-base">◉</span>, badge: "local", hasUrl: true  },
        { id: "llamaserver", label: "llama-server", icon: <span className="text-base">⬡</span>, badge: "local", hasUrl: true  },
      ] as const).map(({ id, label, icon, badge, hasUrl }) => (
        <div
          key={id}
          className="flex flex-col border-b border-[var(--m-border-subtle)] py-2.5 gap-1.5"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--m-surface-raised)] text-base">
              {icon}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-[12px] font-semibold text-[var(--m-text)]">{label}</span>
                <span className="rounded px-1.5 py-px text-[12px] font-bold uppercase tracking-widest bg-[var(--m-local-soft)] text-[var(--m-local)]">
                  {tr(`settings.backends.${badge}`)}
                </span>
              </div>
              {backendStatus[id] && (
                <div className="mt-0.5 inline-flex items-center gap-1.5 text-[12px] text-[var(--m-text-faint)]">
                  <span
                    aria-hidden
                    className={`h-1.5 w-1.5 rounded-full ${
                      backendStatus[id] === "live"
                        ? "bg-[var(--m-local)]"
                        : backendStatus[id] === "checking"
                          ? "animate-pulse bg-[var(--m-text-faint)]"
                          : "border border-[var(--m-text-faint)]"
                    }`}
                  />
                  {backendStatus[id] === "live"
                    ? tr("settings.backends.running")
                    : backendStatus[id] === "checking"
                      ? tr("settings.backends.checking")
                      : tr("settings.backends.notRunning")}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={async () => {
                const next = { ...enabledProviders, [id]: !enabledProviders[id] };
                setEnabledProviders(next);
                await saveBackendSettings({ enabledProviders: next });
              }}
              className={`relative h-[17px] w-[32px] shrink-0 rounded-full transition-colors ${
                enabledProviders[id] ? "bg-[var(--m-accent)]" : "bg-[var(--m-border)]"
              }`}
              role="switch"
            aria-checked={enabledProviders[id]}
            aria-label={label}
            >
              <span
                className={`absolute top-[2px] h-[13px] w-[13px] rounded-full bg-white transition-all ${
                  enabledProviders[id] ? "start-[17px]" : "start-[2px]"
                }`}
              />
            </button>
          </div>
          {hasUrl && (
            <>
              <input
                type="text"
                dir="ltr"
                aria-label={`${label} URL`}
                value={id === "lmstudio" ? lmStudioUrl : llamaServerUrl}
                onChange={(e) => {
                  if (id === "lmstudio") setLmStudioUrl(e.target.value);
                  else setLlamaServerUrl(e.target.value);
                }}
                onBlur={async (e) => {
                  const val = e.target.value.trim();
                  try {
                    new URL(val);
                    setUrlError(null);
                    const key = id === "lmstudio" ? "lmStudioUrl" : "llamaServerUrl";
                    await saveBackendSettings({ [key]: val });
                    if (id === "lmstudio") persistedLmStudioUrlRef.current = val;
                    else persistedLlamaServerUrlRef.current = val;
                  } catch {
                    setUrlError("Invalid URL — must start with http:// or https://");
                    if (id === "lmstudio") setLmStudioUrl(persistedLmStudioUrlRef.current);
                    else setLlamaServerUrl(persistedLlamaServerUrlRef.current);
                  }
                }}
                className="ms-11 rounded border border-[var(--m-border)] bg-[var(--m-surface-raised)] px-2 py-1 font-mono text-[12px] text-[var(--m-text-muted)] focus:outline-none focus:border-[var(--m-accent)]"
                spellCheck={false}
              />
              {urlError && (
                <p className="ms-11 mt-0.5 text-[12px] text-[var(--m-danger)]">{urlError}</p>
              )}
            </>
          )}
        </div>
      ))}
    </div>
  );
}
