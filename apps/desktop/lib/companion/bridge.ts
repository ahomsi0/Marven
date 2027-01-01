// Typed access to the companion half of the preload bridge (electron/companionPreload.js).

import type { CompanionMessage, Personality } from "./brain";
import type { Activity, Strip } from "./behaviour";

export interface CompanionPosition {
  x: number;
  y: number;
  facing: 1 | -1;
  walking: boolean;
  inDock: boolean;
  strip: Strip;
  /** Room above the sprite that is on the screen (px): his box is no taller than this. */
  boxSpace?: number;
  arrived?: boolean;
  /** Sent once after a drag ends, with the final dock state. */
  dropped?: boolean;
  /** With `dropped`: the main process is dropping him to the Dock; `arrived` follows when he lands. */
  falling?: boolean;
}

export interface CompanionSettings {
  speak: boolean;
  scale: 2 | 3 | 4;
  activity: Activity;
  /** Dropped away from the Dock: stay perched there, or fall back to the Dock. */
  drop: "stay" | "dock";
  personality: Personality;
  sleepMinutes: number;
  wakeWord: boolean;
  /** Where new projects are created (a leading ~ is the home folder). */
  projectsDir: string;
  /** The saved appearance (unvalidated; run it through parseLook), or null for the default. */
  look: unknown | null;
}

export const DEFAULT_COMPANION_SETTINGS: CompanionSettings = {
  speak: true,
  scale: 3,
  activity: "lively",
  drop: "stay",
  personality: "playful",
  sleepMinutes: 5,
  wakeWord: false,
  projectsDir: "~/Marven Projects",
  look: null,
};

export interface HitRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Settings pages Mini Me may open: AI keys, General, Mini Me. */
export type CompanionSettingsPage = "keys-ai" | "general" | "mini-me";

/** What Marven's Agent is waiting for the user to answer: a command to run, a file to change, or something else. */
export interface AgentWaiting {
  /** The call that waits. */
  id: string;
  kind: "command" | "change" | "other";
  /** The command, the file or the site; may be "". */
  detail: string;
  /** `detail` is all of it, so "approve" can be said to him. */
  whole: boolean;
}

type Unsubscribe = () => void;

export interface CompanionBridge {
  getSettings(): Promise<CompanionSettings | null>;
  getPosition(): Promise<CompanionPosition | null>;
  setInteractive(on: boolean): void;
  /**
   * Linux only: the `[data-hit]` rects in window (CSS pixel) coordinates. The
   * window is shaped to them (padded), so clicks elsewhere fall through.
   */
  setHitRects(rects: HitRect[]): void;
  setFocusable(on: boolean): void;
  walkTo(x: number): void;
  stop(): void;
  drag(dx: number, dy: number): void;
  drop(): void;
  returnHome(): void;
  /**
   * Hand the thread to the main window: as a chat, or (agent) as a new Agent
   * conversation with the last request pre-filled. With `workspaceRoot` (a
   * project Mini Me built; main checks it is inside the projects folder) the
   * Agent conversation opens on that folder with the thread loaded instead;
   * with `autostart` too, the request is sent straight away (main refuses an
   * autostart unless the folder is a fresh project folder). Without autostart,
   * Marven reuses the Agent conversation already on that folder and adds the
   * messages (by id) it doesn't have. Resolves ok only
   * once Marven's window has received and accepted it.
   */
  openInMarven(
    messages: CompanionMessage[],
    mode?: "agent" | "chat",
    options?: { workspaceRoot?: string; autostart?: boolean },
  ): Promise<HandOffResult>;
  /** Open a folder or file inside the projects folder (main refuses anything else); resolves to "" or an error. */
  openPath(target: string): Promise<string>;
  /** Open a dev server address on this machine in the default browser (main refuses anything else). */
  openUrl(url: string): Promise<boolean>;
  /** Show a project folder (inside the projects folder) in the preview window, served on 127.0.0.1; resolves to its address, or null. */
  showPreview(root: string, name: string): Promise<string | null>;
  /** The project's files changed: the preview window (if open) reloads. */
  previewReload(): void;
  /** The project folders in the projects folder, newest first (`name` is the folder's name). */
  listProjects(): Promise<{ root: string; name: string }[]>;
  /** Where the speech bubble is in this window (the preview docks beside it); null when it closed, which closes the preview too. */
  setBubbleRect(rect: { x: number; y: number; width: number; height: number } | null): void;
  /** The preview window's "Open in Marven" was pressed for this project folder. */
  onPreviewOpenInMarven(cb: (root: string) => void): Unsubscribe;
  /** The clipboard's text, read by the main process (capped); "" when empty. */
  readClipboard(): Promise<string>;
  /** Open Marven's Settings on one of the pages Mini Me may point to (main checks it; default "keys-ai"). */
  openSettings(page?: CompanionSettingsPage): void;
  /** The Agent's waiting approval now, and each time it changes (null: nothing waits). */
  getAgentWaiting(): Promise<AgentWaiting | null>;
  onAgentWaiting(cb: (waiting: AgentWaiting | null) => void): Unsubscribe;
  /** Bring Marven's window to the conversation whose Agent is waiting. */
  reviewAgent(): void;
  /** The user's spoken answer to that Agent. */
  answerAgent(id: string, accept: boolean): void;
  /** What he heard that was no answer to it, for the pill to show. */
  misheardForAgent?(id: string, text: string): void;
  onPosition(cb: (p: CompanionPosition) => void): Unsubscribe;
  onOpenInput(cb: () => void): Unsubscribe;
  onListen(cb: () => void): Unsubscribe;
  /** Marven's window is testing the microphone (true) or done with it: no wake word meanwhile. */
  onHoldMic(cb: (on: boolean) => void): Unsubscribe;
  getHoldMic(): Promise<boolean>;
  onSettings(cb: (s: CompanionSettings) => void): Unsubscribe;
}

/**
 * How an "Open in Marven" hand-off went. "busy": Marven's Agent is running (or
 * another hand-off is waiting); "refused": main's checks said no; "timeout" /
 * "unavailable": the main window didn't answer or wasn't ready; "invalid": the
 * main window couldn't use the thread.
 */
export interface HandOffResult {
  ok: boolean;
  reason?: "busy" | "refused" | "timeout" | "unavailable" | "invalid";
}

export function getCompanionBridge(): CompanionBridge | null {
  if (typeof window === "undefined") return null;
  const electron = (window as unknown as { marvenElectron?: { companion?: CompanionBridge } }).marvenElectron;
  return electron?.companion ?? null;
}

/** The OS the companion window runs on ("darwin", "win32", "linux"), or null outside Electron. */
export function getCompanionPlatform(): string | null {
  if (typeof window === "undefined") return null;
  const platform = (window as unknown as { marvenElectron?: { platform?: unknown } }).marvenElectron?.platform;
  return typeof platform === "string" ? platform : null;
}
