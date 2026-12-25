import { useCallback, useEffect, useMemo, useState } from "react";
import type { AgentSafetyProfile } from "@/types";
import type { InlineCompletionSettings } from "@/lib/completion/settingsClient";
import { getPlanMode, setPlanMode } from "@/lib/agentSettings";
import type { FolderAccessSettings } from "@/lib/agent/safety";
import { folderAccess, readFolderAccessSettings, saveFolderAccess } from "@/lib/folderAccess";
import i18n from "@/lib/i18n";
import { showNotice } from "@/lib/notices";

/**
 * The agent's settings: plan mode, lite mode, what it may do in the open
 * folder, auto-verify / auto-fix and inline completions. Read
 * from the app settings and kept in step when they change.
 */
export function useAgentSettings(workspaceRoot: string | null) {
  const [planMode, setPlanModeState] = useState<boolean>(() => getPlanMode());
  const [liteAgentMode, setLiteAgentModeLocal] = useState<boolean | undefined>(undefined);
  // The user's agent settings (folder access, lite mode) have been read once.
  const [agentSettingsLoaded, setAgentSettingsLoaded] = useState(false);
  const [accessSettings, setAccessSettings] = useState<FolderAccessSettings | null>(null);

  useEffect(() => {
    const refresh = () => void readFolderAccessSettings().then(setAccessSettings).catch(() => {});
    refresh();
    window.addEventListener("marven:settings-changed", refresh);
    return () => window.removeEventListener("marven:settings-changed", refresh);
  }, []);
  // Read again whenever the folder changes: Mini Me allows its own new folders.
  const agentAccess = useMemo<AgentSafetyProfile>(
    () => (accessSettings ? folderAccess(accessSettings, workspaceRoot) : "read-only"),
    [accessSettings, workspaceRoot],
  );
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
        .then((s: { liteAgentMode?: boolean }) => {
          if (typeof s.liteAgentMode === "boolean") {
            setLiteAgentModeLocal(s.liteAgentMode);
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

  /** Saves the choice for the open folder. False (with a message) if it couldn't be saved, so nothing changed. */
  async function changeAgentAccess(access: AgentSafetyProfile): Promise<boolean> {
    if (!workspaceRoot) return false;
    try {
      await saveFolderAccess(workspaceRoot, access);
      setAccessSettings(await readFolderAccessSettings());
      return true;
    } catch {
      showNotice({ tone: "error", text: i18n.t("agent.access.saveFailed") });
      return false;
    }
  }

  return {
    planMode,
    liteAgentMode,
    agentSettingsLoaded,
    agentAccess,
    agentAutoVerifyEnabled,
    agentAutoVerifyCommands,
    agentAutoFixEnabled,
    inlineCompletionSettings,
    handlePlanModeChange,
    changeAgentAccess,
  };
}
