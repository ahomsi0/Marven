"use client";

import { useSyncExternalStore } from "react";

/**
 * How the agent's page is arranged. "hybrid": the editor has the main space and
 * the chat sits beside it. "chat-first": the chat is the page, and files,
 * changes and the terminal open in a panel beside it.
 */
export type AgentLayout = "hybrid" | "chat-first";

const KEY = "marven-agent-layout";
const CHANGE_EVENT = "marven:agent-layout-change";

export function getAgentLayout(): AgentLayout {
  try {
    return localStorage.getItem(KEY) === "chat-first" ? "chat-first" : "hybrid";
  } catch {
    return "hybrid";
  }
}

export function setAgentLayout(layout: AgentLayout): void {
  try { localStorage.setItem(KEY, layout); } catch { /* no storage: stays Hybrid */ }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onChange); // another window
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export const useAgentLayout = (): AgentLayout => useSyncExternalStore(subscribe, getAgentLayout, () => "hybrid");
