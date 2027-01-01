"use client";

import { useEffect, useState } from "react";
import { getAgentBrowsing, setAgentBrowsing } from "@/lib/agentSettings";
import type { BrowserBridge } from "@/lib/inAppBrowser";
import { useT } from "@/lib/i18n";
import { Group, Row, Switch } from "../primitives";
import { fieldHint, labelClass, rowsClass, textareaClass } from "../styles";
import type { StoredSettings } from "../types";

// Called by SettingsModal, which fills it from the stored settings (see
// applySettings) and keeps it while other pages are shown.
export function useAgentSettings(saveBackendSettings: (patch: Record<string, unknown>) => Promise<void>) {
  const [agentBrowsing, setAgentBrowsingState] = useState<boolean>(false);
  const [agentAutoVerifyEnabled, setAgentAutoVerifyEnabled] = useState<boolean>(false);
  const [agentAutoVerifyCommands, setAgentAutoVerifyCommands] = useState<string>("");
  const [agentAutoFixEnabled, setAgentAutoFixEnabled] = useState<boolean>(true);
  const [agentModelFallbacks, setAgentModelFallbacks] = useState<string>("");
  const [liteAgentMode, setLiteAgentModeState] = useState<boolean>(false);
  useEffect(() => {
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
  }

  return {
    applySettings,
    saveBackendSettings,
    agentBrowsing,
    setAgentBrowsingState,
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
    agentBrowsing,
    setAgentBrowsingState,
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

  async function save(patch: Record<string, unknown>) {
    await saveBackendSettings(patch);
    window.dispatchEvent(new CustomEvent("marven:settings-changed"));
  }

  return (
    <>
      <div className={rowsClass}>
        <Row label={tr("settings.general.agentAccess")} hint={tr("settings.general.agentAccessHint")} />

        {/* Desktop app only */}
        {browserBridge && (
          <Row id="agent-browsing-label" label={tr("settings.general.agentBrowsing")} hint={tr("settings.general.agentBrowsingHint")}>
            <Switch
              labelledBy="agent-browsing-label"
              checked={agentBrowsing}
              onChange={(next) => {
                setAgentBrowsingState(next);
                setAgentBrowsing(next);
              }}
            />
          </Row>
        )}

        <div className="space-y-4">
          <Row label={tr("settings.general.autoVerify")} hint={tr("settings.general.autoVerifyHint")}>
            <Switch
              label={tr("settings.general.autoVerify")}
              checked={agentAutoVerifyEnabled}
              onChange={(next) => {
                setAgentAutoVerifyEnabled(next);
                void save({ agentAutoVerifyEnabled: next });
              }}
            />
          </Row>
          <div>
            <label htmlFor="agent-verify-commands" className={labelClass}>{tr("settings.general.verifyCommands")}</label>
            <textarea
              id="agent-verify-commands"
              value={agentAutoVerifyCommands}
              onChange={(e) => setAgentAutoVerifyCommands(e.target.value)}
              onBlur={() => void save({ agentAutoVerifyCommands })}
              rows={3}
              placeholder={tr("settings.general.verifyPlaceholder")}
              className={`${textareaClass} font-mono`}
            />
            <p className={fieldHint}>{tr("settings.general.verifyHint")}</p>
          </div>
          {/* Test-and-fix: only meaningful while auto-verify is on */}
          <div className={agentAutoVerifyEnabled ? "" : "opacity-50"}>
            <Row label={tr("settings.general.autoFix")} hint={tr("settings.general.autoFixHint")}>
              <Switch
                label={tr("settings.general.autoFix")}
                checked={agentAutoFixEnabled}
                disabled={!agentAutoVerifyEnabled}
                onChange={(next) => {
                  setAgentAutoFixEnabled(next);
                  void save({ agentAutoFixEnabled: next });
                }}
              />
            </Row>
          </div>
        </div>
      </div>

      <Group title={tr("settings.general.agent")}>
        <div className={rowsClass}>
          <div className="space-y-3">
            <Row label={tr("settings.general.failover")} hint={tr("settings.general.failoverHint")} />
            <div>
              <textarea
                aria-label={tr("settings.general.failover")}
                value={agentModelFallbacks}
                onChange={(e) => setAgentModelFallbacks(e.target.value)}
                onBlur={() => void save({
                  agentModelFallbacks: agentModelFallbacks.split(/\r?\n/).map((l) => l.trim()).filter(Boolean),
                })}
                rows={3}
                placeholder={tr("settings.general.failoverPlaceholder")}
                className={`${textareaClass} font-mono`}
              />
              <p className={fieldHint}>{tr("settings.general.failoverProviders")}</p>
            </div>
          </div>

          <Row label={tr("settings.general.liteMode")} hint={tr("settings.general.liteModeHint")}>
            <Switch
              label={tr("settings.general.liteMode")}
              checked={liteAgentMode}
              onChange={(next) => {
                setLiteAgentModeState(next);
                void save({ liteAgentMode: next });
              }}
            />
          </Row>
        </div>
      </Group>
    </>
  );
}
