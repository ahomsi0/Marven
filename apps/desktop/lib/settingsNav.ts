"use client";

// Window events for jumping to a Settings page from anywhere in the app.
//
//   marven:report-problem   (no detail)
//     Opens Settings → About with the "Report a problem" panel open. Dispatch it
//     from anywhere (e.g. the command palette):
//       window.dispatchEvent(new CustomEvent("marven:report-problem"));
//
//   marven:open-settings    detail: SettingsRequest
//     Switches an open Settings view to `page`. Fired by openSettingsPage();
//     a mounted SettingsModal listens for it. If no Settings view is mounted,
//     <GlobalPanels> shows the requested panel as a standalone dialog instead
//     (Settings' open state lives in ChatLayout / the agent tab bar). A
//     Settings host that wants to open itself can listen for this event too:
//     the request is also kept as "pending" and a SettingsModal mounted within
//     the next moment picks it up.

export const REPORT_PROBLEM_EVENT = "marven:report-problem";
export const OPEN_SETTINGS_EVENT = "marven:open-settings";

/** Every Settings page, in nav order. */
export const SETTINGS_PAGES = [
  "profile",
  "general",
  "appearance",
  "voice",
  "agent",
  "editor",
  "memory",
  "data",
  "ai-backends",
  "keys-ai",
  "keys-voice",
  "connectors",
  "browser",
  "shortcuts",
  "keyboard",
  "terminal",
  "templates",
  "mini-me",
  "commands",
  "about",
] as const;

export type SettingsRequestPage = (typeof SETTINGS_PAGES)[number];

/**
 * The settings on each page, as translation keys: what Settings' search and the
 * command palette look through besides the page's own title and description.
 */
export const SETTINGS_TERMS: Partial<Record<SettingsRequestPage, string[]>> = {
  general: ["general.systemPrompt"],
  appearance: ["general.theme_dark", "general.theme_light", "general.theme_midnight", "general.theme_aurora"],
  voice: [
    "mic.title", "mic.test", "mic.wake", "general.speechOutput", "general.voiceRecognition", "general.voiceLanguage", "general.askModel", "general.customWakeWord",
    "general.pushToTalk", "general.onDeviceModels", "general.voiceId",
  ],
  agent: [
    "general.agentAccess", "general.agentBrowsing", "general.autoVerify", "general.verifyCommands", "general.autoFix",
    "general.failover", "general.liteMode",
  ],
  editor: ["general.formatOnSave", "general.inlineCompletions", "general.indexing", "general.exclusions"],
  data: ["general.yourData", "general.backupDownload", "general.backupRestore", "general.browsingData"],
  browser: ["browser.searchEngine", "browser.openLinks"],
  commands: ["commands.slash", "commands.natural"],
};

/** Pages matching what was typed, with the names of the settings on them that match. */
export function searchSettings(
  query: string,
  pages: readonly SettingsRequestPage[],
  tr: (key: string) => string,
): { page: SettingsRequestPage; found: string[] }[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const has = (text: string) => words.every((w) => text.toLowerCase().includes(w));
  return pages.flatMap((page) => {
    const found = (SETTINGS_TERMS[page] ?? []).map((key) => tr(`settings.${key}`)).filter(has);
    const own = `${tr(`settings.pages.${page}.title`)} ${tr(`settings.pages.${page}.description`)}`;
    return found.length > 0 || has(own) ? [{ page, found }] : [];
  });
}

export interface SettingsRequest {
  page: SettingsRequestPage;
  /** Open the "Report a problem" panel (About page). */
  reportProblem?: boolean;
  /** Workspace whose project memory to show (Memory page). */
  workspaceRoot?: string | null;
}

let mounted = 0;
let pending: { request: SettingsRequest; at: number } | null = null;
const PENDING_TTL_MS = 2000;

/** Called by SettingsModal while it is mounted; returns the unregister function. */
export function registerSettingsMount(): () => void {
  mounted += 1;
  return () => {
    mounted = Math.max(0, mounted - 1);
  };
}

export function isSettingsMounted(): boolean {
  return mounted > 0;
}

/** A request made in the last couple of seconds that no Settings view has handled yet. */
export function takePendingSettingsRequest(): SettingsRequest | null {
  const p = pending;
  pending = null;
  if (!p || Date.now() - p.at > PENDING_TTL_MS) return null;
  return p.request;
}

export function clearPendingSettingsRequest(): void {
  pending = null;
}

/** Ask the app to show a Settings page (see the event notes above). */
export function openSettingsPage(request: SettingsRequest): void {
  if (typeof window === "undefined") return;
  pending = { request, at: Date.now() };
  window.dispatchEvent(new CustomEvent<SettingsRequest>(OPEN_SETTINGS_EVENT, { detail: request }));
}
