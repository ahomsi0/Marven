"use client";

import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n";
import { callSummary, waitingCall } from "@/lib/pendingApproval";
import type { ToolCallState } from "@/types";

interface Spoken {
  role: string;
  content: string;
  toolCalls?: ToolCallState[];
}

/** Markdown as it would be read out: no symbols, and code blocks only named. */
export function plainText(markdown: string, codeLabel: string): string {
  return markdown
    .replace(/```[\s\S]*?(```|$)/g, ` ${codeLabel} `)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/[*_`~|]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Tells a screen reader when a reply starts, what it says once it's finished
 * (not word by word while it's written), and when an approval is waiting.
 */
export function ReplyAnnouncer({ messages, busy }: { messages: Spoken[]; busy: boolean }) {
  const { t } = useT();
  const last = messages[messages.length - 1];
  const waiting = waitingCall(messages, busy);
  const wasBusy = useRef(busy);
  const [status, setStatus] = useState("");

  useEffect(() => {
    if (busy === wasBusy.current) return;
    wasBusy.current = busy;
    if (busy) setStatus(t("access.working"));
    else {
      const text = last?.role === "assistant" ? plainText(last.content, t("access.codeBlock")) : "";
      setStatus(text ? t("access.replied", { text }) : t("access.finished"));
    }
  }, [busy, last, t]);

  return (
    <>
      <div role="status" aria-live="polite" className="sr-only">{status}</div>
      <div role="alert" className="sr-only">{waiting ? t("access.approvalNeeded", { action: callSummary(waiting) }) : ""}</div>
    </>
  );
}
