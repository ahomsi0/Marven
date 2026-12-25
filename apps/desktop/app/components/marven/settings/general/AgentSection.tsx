"use client";

import { useEffect, useState } from "react";
import type { AgentSafetyProfile } from "@/types";
import { getAgentBrowsing, getRequireWriteApproval, setAgentBrowsing, setRequireWriteApproval } from "@/lib/agentSettings";
import { normalizeAgentSafetyProfile } from "@/lib/agent/safety";
import type { BrowserBridge } from "@/lib/inAppBrowser";
import { useT } from "@/lib/i18n";
import { Dropdown } from "../../Dropdown";
import type { StoredSettings } from "../types";

// Called by SettingsModal, which fills it from the stored settings (see
// applySettings) and keeps it while other pages are shown.
export function useAgentSettings(saveBackendSettings: (patch: Record<string, unknown>) => Promise<void>) {
  const [requireWriteApproval, setRequireWriteApprovalState] = useState<boolean>(false);
  const [agentBrowsing, setAgentBrowsingState] = useState<boolean>(false);
  const [agentSafetyProfile, setAgentSafetyProfile] = useState<AgentSafetyProfile>("ask-before-write");
  const [agentAutoVerifyEnabled, setAgentAutoVerifyEnabled] = useState<boolean>(false);
  const [agentAutoVerifyCommands, setAgentAutoVerifyCommands] = useState<string>("");
  const [agentAutoFixEnabled, setAgentAutoFixEnabled] = useState<boolean>(true);
  const [agentModelFallbacks, setAgentModelFallbacks] = useState<string>("");
  const [liteAgentMode, setLiteAgentModeState] = useState<boolean>(false);
  useEffect(() => {
    setRequireWriteApprovalState(getRequireWriteApproval());
    setAgentBrowsingState(getAgentBrowsing());
  }, []);

  function applySettings(s: StoredSettings) {
    if (typeof s.liteAgentMode === "boolean") {
      setLiteAgentModeState(s.liteAgentMode);
    }
    if (typeof s.agentAutoVerifyEnabled === "boolean") {
      setAgentAutoVerifyEnabled(s.agentAutoVerifyEnabled);
    }
    if (typeof s.agentAutoFixEnabled === "boolean") setAgentAutoFixEnabled(s.agentAutoFixEnabled);
    if (typeof s.agentAutoVerifyCommands === "string") {
      setAgentAutoVerifyCommands(s.agentAutoVerifyCommands);
    }
    if (Array.isArray(s.agentModelFallbacks)) {
      setAgentModelFallbacks(
        (s.agentModelFallbacks as unknown[]).filter((x): x is string => typeof x === "string").join("\n"),
      );
    }
    if (typeof s.agentSafetyProfile === "string") {
      setAgentSafetyProfile(normalizeAgentSafetyProfile(s.agentSafetyProfile));
    }
  }

  return {
    applySettings,
    saveBackendSettings,
    requireWriteApproval,
    setRequireWriteApprovalState,
    agentBrowsing,
    setAgentBrowsingState,
    agentSafetyProfile,
    setAgentSafetyProfile,
    agentAutoVerifyEnabled,
    setAgentAutoVerifyEnabled,
    agentAutoVerifyCommands,
    setAgentAutoVerifyCommands,
    agentAutoFixEnabled,
    setAgentAutoFixEnabled,
    agentModelFallbacks,
    setAgentModelFallbacks,
    liteAgentMode,
    setLiteAgentModeState,
  };
}

export type AgentSettings = ReturnType<typeof useAgentSettings>;

interface AgentSectionProps {
  settings: AgentSettings;
  // The agent-browsing toggle is shown only in the desktop app.
  browserBridge: BrowserBridge | null;
}

export function AgentSection({ settings, browserBridge }: AgentSectionProps) {
  const { t: tr } = useT();
  const {
    saveBackendSettings,
    requireWriteApproval,
    setRequireWriteApprovalState,
    agentBrowsing,
    setAgentBrowsingState,
    agentSafetyProfile,
    setAgentSafetyProfile,
    agentAutoVerifyEnabled,
    setAgentAutoVerifyEnabled,
    agentAutoVerifyCommands,
    setAgentAutoVerifyCommands,
    agentAutoFixEnabled,
    setAgentAutoFixEnabled,
    agentModelFallbacks,
    setAgentModelFallbacks,
    liteAgentMode,
    setLiteAgentModeState,
  } = settings;

  return (
    <>
      {/* Require write approval toggle */}
      <div className="rounded-lg border border-[var(--m-border-subtle)] bg-[var(--m-surface)] p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 className="text-[13px] font-medium text-[var(--m-text)]">{tr("settings.general.requireApproval")}</h3>
            <p className="mt-0.5 text-[12px] text-[var(--m-text-faint)]">
              {tr("settings.general.requireApprovalHint")}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-label={tr("settings.general.requireApproval")}
            aria-checked={requireWriteApproval}
            onClick={() => {
              const next = !requireWriteApproval;
              setRequireWriteApprovalState(next);
              setRequireWriteApproval(next);
            }}
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
              requireWriteApproval ? "bg-[var(--m-accent)]" : "bg-[var(--m-border)]"
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                requireWriteApproval ? "translate-x-5 rtl:-translate-x-5" : "translate-x-1 rtl:-translate-x-1"
              }`}
            />
          </button>
        </div>
      </div>

      {/* Let the agent use the browser toggle (desktop app only) */}
      {browserBridge && (
        <div className="rounded-lg border border-[var(--m-border-subtle)] bg-[var(--m-surface)] p-4">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <h3 id="agent-browsing-label" className="text-[13px] font-medium text-[var(--m-text)]">{tr("settings.general.agentBrowsing")}</h3>
              <p className="mt-0.5 text-[12px] text-[var(--m-text-faint)]">
                {tr("settings.general.agentBrowsingHint")}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-labelledby="agent-browsing-label"
              aria-checked={agentBrowsing}
              onClick={() => {
                const next = !agentBrowsing;
                setAgentBrowsingState(next);
                setAgentBrowsing(next);
              }}
              className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                agentBrowsing ? "bg-[var(--m-accent)]" : "bg-[var(--m-border)]"
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                  agentBrowsing ? "translate-x-5 rtl:-translate-x-5" : "translate-x-1 rtl:-translate-x-1"
                }`}
              />
            </button>
          </div>
        </div>
      )}

      <div className="rounded-lg border border-[var(--m-border-subtle)] bg-[var(--m-surface)] p-4">
        <label id="agent-safety-profile-label" className="block text-[13px] font-medium text-[var(--m-text)]" htmlFor="agent-safety-profile">
          {tr("settings.general.safetyProfile")}
        </label>
        <p className="mt-0.5 text-[12px] text-[var(--m-text-faint)]">
          {tr("settings.general.safetyProfileHint")}
        </p>
        <Dropdown<AgentSafetyProfile>
          id="agent-safety-profile"
          aria-labelledby="agent-safety-profile-label"
          value={agentSafetyProfile}
          onChange={async (next) => {
            setAgentSafetyProfile(next);
            await saveBackendSettings({ agentSafetyProfile: next });
            window.dispatchEvent(new CustomEvent("marven:settings-changed"));
          }}
          options={[
            { value: "read-only", label: tr("settings.general.safetyReadOnly") },
            { value: "ask-before-write", label: tr("settings.general.safetyAskBeforeWrite") },
            { value: "trusted", label: tr("settings.general.safetyTrusted") },
          ]}
          className="mt-3 w-full"
        />
      </div>

      <div className="rounded-lg border border-[var(--m-border-subtle)] bg-[var(--m-surface)] p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 className="text-[13px] font-medium text-[var(--m-text)]">{tr("settings.general.autoVerify")}</h3>
            <p className="mt-0.5 text-[12px] text-[var(--m-text-faint)]">
              {tr("settings.general.autoVerifyHint")}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-label={tr("settings.general.autoVerify")}
            aria-checked={agentAutoVerifyEnabled}
            onClick={async () => {
              const next = !agentAutoVerifyEnabled;
              setAgentAutoVerifyEnabled(next);
              await saveBackendSettings({ agentAutoVerifyEnabled: next });
              window.dispatchEvent(new CustomEvent("marven:settings-changed"));
            }}
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
              agentAutoVerifyEnabled ? "bg-[var(--m-accent)]" : "bg-[var(--m-border)]"
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                agentAutoVerifyEnabled ? "translate-x-5 rtl:-translate-x-5" : "translate-x-1 rtl:-translate-x-1"
              }`}
            />
          </button>
        </div>
        <div className="mt-3">
          <label className="mb-1 block text-[12px] text-[var(--m-text-muted)]">
            {tr("settings.general.verifyCommands")}
          </label>
          <textarea
            value={agentAutoVerifyCommands}
            onChange={(e) => setAgentAutoVerifyCommands(e.target.value)}
            onBlur={async () => {
              await saveBackendSettings({ agentAutoVerifyCommands });
              window.dispatchEvent(new CustomEvent("marven:settings-changed"));
            }}
            rows={3}
            placeholder={tr("settings.general.verifyPlaceholder")}
            className="w-full resize-none rounded-md border border-[var(--m-border)] bg-[var(--m-surface-2)] px-3 py-2 font-mono text-[12px] text-[var(--m-text)] outline-none placeholder:text-[var(--m-text-faint)] focus:border-[var(--m-accent)]/60"
          />
          <p className="mt-1 text-[12px] text-[var(--m-text-faint)]">
            {tr("settings.general.verifyHint")}
          </p>
        </div>
        {/* Test-and-fix: only meaningful while auto-verify is on */}
        <div className={`mt-3 flex items-start justify-between gap-4 ${agentAutoVerifyEnabled ? "" : "opacity-50"}`}>
          <div className="min-w-0">
            <h4 className="text-[12px] font-medium text-[var(--m-text)]">{tr("settings.general.autoFix")}</h4>
            <p className="mt-0.5 text-[12px] text-[var(--m-text-faint)]">{tr("settings.general.autoFixHint")}</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-label={tr("settings.general.autoFix")}
            aria-checked={agentAutoFixEnabled}
            disabled={!agentAutoVerifyEnabled}
            onClick={async () => {
              const next = !agentAutoFixEnabled;
              setAgentAutoFixEnabled(next);
              await saveBackendSettings({ agentAutoFixEnabled: next });
              window.dispatchEvent(new CustomEvent("marven:settings-changed"));
            }}
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
              agentAutoFixEnabled ? "bg-[var(--m-accent)]" : "bg-[var(--m-border)]"
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                agentAutoFixEnabled ? "translate-x-5 rtl:-translate-x-5" : "translate-x-1 rtl:-translate-x-1"
              }`}
            />
          </button>
        </div>
      </div>

      {/* Agent section */}
      <h3 className="text-[13px] font-medium text-[var(--m-text)]">{tr("settings.general.agent")}</h3>

      {/* Model fallback chain */}
      <div className="rounded-lg border border-[var(--m-border-subtle)] bg-[var(--m-surface)] p-4">
        <h3 className="text-[13px] font-medium text-[var(--m-text)]">{tr("settings.general.failover")}</h3>
        <p className="mt-0.5 text-[12px] text-[var(--m-text-faint)]">
          {tr("settings.general.failoverHint")}
        </p>
        <div className="mt-3">
          <textarea
            value={agentModelFallbacks}
            onChange={(e) => setAgentModelFallbacks(e.target.value)}
            onBlur={async () => {
              const lines = agentModelFallbacks
                .split(/\r?\n/)
                .map((l) => l.trim())
                .filter(Boolean);
              await saveBackendSettings({ agentModelFallbacks: lines });
              window.dispatchEvent(new CustomEvent("marven:settings-changed"));
            }}
            rows={3}
            placeholder={tr("settings.general.failoverPlaceholder")}
            className="w-full resize-none rounded-md border border-[var(--m-border)] bg-[var(--m-surface-2)] px-3 py-2 font-mono text-[12px] text-[var(--m-text)] outline-none placeholder:text-[var(--m-text-faint)] focus:border-[var(--m-accent)]/60"
          />
          <p className="mt-1 text-[12px] text-[var(--m-text-faint)]">
            {tr("settings.general.failoverProviders")}
          </p>
        </div>
      </div>

      {/* Lite agent mode toggle */}
      <div className="rounded-lg border border-[var(--m-border-subtle)] bg-[var(--m-surface)] p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 className="text-[13px] font-medium text-[var(--m-text)]">{tr("settings.general.liteMode")}</h3>
            <p className="mt-0.5 text-[12px] text-[var(--m-text-faint)]">
              {tr("settings.general.liteModeHint")}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-label={tr("settings.general.liteMode")}
            aria-checked={liteAgentMode}
            onClick={async () => {
              const next = !liteAgentMode;
              setLiteAgentModeState(next);
              await saveBackendSettings({ liteAgentMode: next });
              window.dispatchEvent(new CustomEvent("marven:settings-changed"));
            }}
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
              liteAgentMode ? "bg-[var(--m-accent)]" : "bg-[var(--m-border)]"
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                liteAgentMode ? "translate-x-5 rtl:-translate-x-5" : "translate-x-1 rtl:-translate-x-1"
              }`}
            />
          </button>
        </div>
      </div>
    </>
  );
}
