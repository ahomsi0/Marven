"use client";

import { useEffect, useState, type Dispatch, type MutableRefObject, type ReactNode, type SetStateAction } from "react";
import { Icon, type IconName } from "../Icons";
import { useT } from "@/lib/i18n";
import { Group, Switch } from "./primitives";
import { inputClass, pageClass, rowTitle, rowsClass } from "./styles";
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

/** One provider: what it is, how it's doing, and whether Marven may use it. */
function Provider({ icon, name, status, checked, onChange, children }: {
  icon: IconName;
  name: string;
  status?: ReactNode;
  checked: boolean;
  onChange: () => void;
  children?: ReactNode;
}) {
  return (
    <div>
      <div className="flex items-center gap-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[var(--m-surface-2)] text-[var(--m-text-muted)]">
          <Icon name={icon} />
        </span>
        <div className="min-w-0 flex-1">
          <div className={rowTitle}>{name}</div>
          {status && <div className="text-caption text-[var(--m-text-muted)]">{status}</div>}
        </div>
        <Switch label={name} checked={checked} onChange={onChange} />
      </div>
      {children && <div className="mt-2 ps-11">{children}</div>}
    </div>
  );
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
  // The server whose URL was refused.
  const [urlError, setUrlError] = useState<ProviderId | null>(null);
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

  const toggle = (id: ProviderId) => {
    const next = { ...enabledProviders, [id]: !enabledProviders[id] };
    setEnabledProviders(next);
    void saveBackendSettings({ enabledProviders: next });
  };

  return (
    <div className={pageClass}>
      <Group title={tr("settings.backends.cloud")}>
        <div className={rowsClass}>
          {([
            { id: "groq", label: "Groq", icon: "lightning-fill", models: 5 },
            { id: "openai", label: "OpenAI", icon: "chat-circle", models: 4 },
            { id: "anthropic", label: "Anthropic", icon: "sparkle-fill", models: 3 },
            { id: "nim", label: "NIM", icon: "cpu", models: 5 },
            { id: "openrouter", label: "OpenRouter", icon: "tree-structure", models: 5 },
          ] as const).map(({ id, label, icon, models }) => (
            <Provider
              key={id}
              icon={icon}
              name={label}
              status={tr("settings.backends.models", { count: models })}
              checked={enabledProviders[id]}
              onChange={() => toggle(id)}
            />
          ))}

          {/* The user's own Claude Code (opt-in) */}
          <Provider
            icon="code"
            name={tr("settings.backends.claudeCode")}
            status={enabledProviders.claudecode && (
              claudeCodeState === "checking"
                ? tr("settings.backends.checking")
                : claudeCodeState === "ready"
                  ? tr("settings.backends.claudeCodeReady")
                  : claudeCodeState === "missing"
                    ? tr("settings.backends.claudeCodeMissing")
                    : tr("settings.backends.claudeCodeSignedOut")
            )}
            checked={enabledProviders.claudecode}
            onChange={() => toggle("claudecode")}
          >
            <p className="text-ui text-[var(--m-text-muted)]">{tr("settings.backends.claudeCodeHint")}</p>
          </Provider>
        </div>
      </Group>

      <Group title={tr("settings.backends.local")}>
        <div className={rowsClass}>
          {([
            { id: "ollama", label: "Ollama", icon: "cube", hasUrl: false },
            { id: "lmstudio", label: "LM Studio", icon: "app-window", hasUrl: true },
            { id: "llamaserver", label: "llama-server", icon: "hard-drives", hasUrl: true },
          ] as const).map(({ id, label, icon, hasUrl }) => (
            <Provider
              key={id}
              icon={icon}
              name={label}
              status={
                <span className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden
                    className={`h-1.5 w-1.5 rounded-full ${
                      backendStatus[id] === "live"
                        ? "bg-[var(--m-success)]"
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
                </span>
              }
              checked={enabledProviders[id]}
              onChange={() => toggle(id)}
            >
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
                        setUrlError(id);
                        if (id === "lmstudio") setLmStudioUrl(persistedLmStudioUrlRef.current);
                        else setLlamaServerUrl(persistedLlamaServerUrlRef.current);
                      }
                    }}
                    className={`${inputClass} font-mono`}
                    spellCheck={false}
                  />
                  {urlError === id && (
                    <p role="alert" className="mt-1.5 text-caption text-[var(--m-danger)]">{tr("settings.backends.invalidUrl")}</p>
                  )}
                </>
              )}
            </Provider>
          ))}
        </div>
      </Group>
    </div>
  );
}
