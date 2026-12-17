import { useCallback, useEffect, useState } from "react";
import type { AgentSafetyProfile } from "@/types";
import type { InlineCompletionSettings } from "@/lib/completion/settingsClient";
import { getPlanMode, setPlanMode } from "@/lib/agentSettings";
import { normalizeAgentSafetyProfile } from "@/lib/agent/safety";
import { isWorkspaceTrusted, setWorkspaceTrusted } from "@/lib/workspaceTrust";

/**
 * The agent's settings: plan mode, lite mode, safety profile, whether the
 * open folder is trusted, auto-verify / auto-fix and inline completions. Read
 * from the app settings and kept in step when they change.
 */
export function useAgentSettings(workspaceRoot: string | null) {
  const [planMode, setPlanModeState] = useState<boolean>(() => getPlanMode());
  const [liteAgentMode, setLiteAgentModeLocal] = useState<boolean | undefined>(undefined);
  const [agentSafetyProfile, setAgentSafetyProfile] = useState<AgentSafetyProfile>("ask-before-write");
  // The user's agent settings (safety profile, lite mode) have been read once.
  const [agentSettingsLoaded, setAgentSettingsLoaded] = useState(false);
  const [workspaceTrusted, setWorkspaceTrustedState] = useState(false);

  useEffect(() => {
    setWorkspaceTrustedState(isWorkspaceTrusted(workspaceRoot));
  }, [workspaceRoot]);
  const [agentAutoVerifyEnabled, setAgentAutoVerifyEnabled] = useState<boolean>(false);
  const [agentAutoVerifyCommands, setAgentAutoVerifyCommands] = useState<string>("");
  const [agentAutoFixEnabled, setAgentAutoFixEnabled] = useState<boolean>(true);
  const [inlineCompletionSettings, setInlineCompletionSettings] = useState<InlineCompletionSettings | null>(null);

  // Read liteAgentMode from electron settings and keep in sync with changes.
  useEffect(() => {
    const el = typeof window !== "undefined"
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ? (window as any).marvenElectron
      : null;
    if (!el?.getSettings) return;
    const refresh = () => {
      el.getSettings()
        .then((s: { liteAgentMode?: boolean; agentSafetyProfile?: AgentSafetyProfile }) => {
          if (typeof s.liteAgentMode === "boolean") {
            setLiteAgentModeLocal(s.liteAgentMode);
          }
          if (typeof s.agentSafetyProfile === "string") {
            setAgentSafetyProfile(normalizeAgentSafetyProfile(s.agentSafetyProfile));
          }
          setAgentSettingsLoaded(true);
        })
        .catch(() => {});
    };
    refresh();
    window.addEventListener("marven:settings-changed", refresh);
    return () => window.removeEventListener("marven:settings-changed", refresh);
  }, []);

  useEffect(() => {
    const el = typeof window !== "undefined"
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ? (window as any).marvenElectron
      : null;
    if (!el?.getSettings) return;
    const refresh = () => {
      el.getSettings()
        .then((s: { agentAutoVerifyEnabled?: boolean; agentAutoVerifyCommands?: string; agentAutoFixEnabled?: boolean }) => {
          setAgentAutoVerifyEnabled(s.agentAutoVerifyEnabled === true);
          setAgentAutoFixEnabled(s.agentAutoFixEnabled !== false);
          setAgentAutoVerifyCommands(typeof s.agentAutoVerifyCommands === "string" ? s.agentAutoVerifyCommands : "");
        })
        .catch(() => {});
    };
    refresh();
    window.addEventListener("marven:settings-changed", refresh);
    return () => window.removeEventListener("marven:settings-changed", refresh);
  }, []);

  // Inline-completion settings — load on mount + subscribe to changes.
  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      import("@/lib/completion/settingsClient").then(({ readInlineCompletionSettings }) =>
        readInlineCompletionSettings(),
      ).then((s) => {
        if (!cancelled) setInlineCompletionSettings(s);
      }).catch(() => {});
    };
    refresh();
    window.addEventListener("marven:settings-changed", refresh);
    return () => {
      cancelled = true;
      window.removeEventListener("marven:settings-changed", refresh);
    };
  }, []);

  const handlePlanModeChange = useCallback((v: boolean) => {
    setPlanMode(v);
    setPlanModeState(v);
  }, []);

  function handleWorkspaceTrustChange(trusted: boolean) {
    if (!workspaceRoot) return;
    setWorkspaceTrusted(workspaceRoot, trusted);
    setWorkspaceTrustedState(trusted);
  }

  return {
    planMode,
    liteAgentMode,
    agentSafetyProfile,
    agentSettingsLoaded,
    workspaceTrusted,
    agentAutoVerifyEnabled,
    agentAutoVerifyCommands,
    agentAutoFixEnabled,
    inlineCompletionSettings,
    handlePlanModeChange,
    handleWorkspaceTrustChange,
  };
}
