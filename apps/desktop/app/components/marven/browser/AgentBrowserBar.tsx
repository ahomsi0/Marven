"use client";

import { useSyncExternalStore } from "react";
import { useT } from "@/lib/i18n";
import { isBrowserApprovalWaiting, onBrowserApprovalWaiting } from "@/lib/browserApprovalWait";
import type { AgentActivity, BrowserBridge } from "@/lib/inAppBrowser";
import { MarvenLogo } from "../MarvenLogo";
import { smallButton } from "../settings/styles";
import { agentLine } from "./agentLine";

/**
 * Between the toolbar and the page while an agent run uses the browser: what
 * the agent is doing, with Take over / Resume and Stop. Stop goes to
 * useAgentStream through a window event, like the input bar's Stop.
 */
export function AgentBrowserBar({ bridge, activity }: { bridge: BrowserBridge; activity: AgentActivity }) {
  const { t } = useT();
  const approvalWaiting = useSyncExternalStore(onBrowserApprovalWaiting, isBrowserApprovalWaiting, () => false);
  const line = agentLine(t, activity, approvalWaiting);

  return (
    <div
      className="flex h-10 shrink-0 items-center gap-2 border-b border-[var(--m-border-subtle)] bg-[var(--m-accent-soft)] ps-3 pe-1.5 text-ui text-[var(--m-text)]"
    >
      <MarvenLogo size={16} thinking={activity.state === "acting"} decorative />
      <span role="status" aria-live="polite" className="min-w-0 flex-1 truncate" dir="auto">{line}</span>
      {activity.state === "acting" ? (
        <button type="button" className={smallButton} onClick={() => bridge.agent.takeOver()}>{t("browser.agent.takeOver")}</button>
      ) : activity.reason === "user" ? (
        <button type="button" className={smallButton} onClick={() => bridge.agent.resume()}>{t("browser.agent.resume")}</button>
      ) : null}
      <button
        type="button"
        className={`${smallButton} hover:text-[var(--m-danger)]`}
        onClick={() => window.dispatchEvent(new Event("marven:agent-stop"))}
      >
        {t("browser.agent.stop")}
      </button>
    </div>
  );
}
