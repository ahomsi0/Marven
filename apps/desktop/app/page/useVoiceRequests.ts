import { useEffect, useRef, useState, type MutableRefObject } from "react";
import type { Conversation, ConversationMode } from "@/types";
import i18n from "@/lib/i18n";
import { projectNameFor } from "@/lib/companion/brain";
import { parseCommand } from "@/lib/commandParser";
import { sameRoot } from "@/lib/editorBuffers";
import { showNotice } from "@/lib/notices";
import { createConversation, createConversationWithMode } from "@/lib/storage";
import { isStopCommand } from "@/lib/voice/stopCommand";
import { voiceTarget } from "@/lib/voice/target";
import type { Setter } from "./chatHelpers";

/** A conversation that hasn't opened by then gets the request in its message box instead. */
const OPEN_MAX_MS = 15_000;

interface VoiceRequestsArgs {
  conversations: Conversation[];
  setConversations: Setter<Conversation[]>;
  activeConversationId: string | null;
  activeMode: ConversationMode;
  openConversation: (id: string) => void;
  /** Chats with a reply on its way. */
  loadingConvIds: ReadonlySet<string>;
  agentRunning: boolean;
  /** The agent conversation that is loaded (and working, if one is). */
  lastAgentConvIdRef: MutableRefObject<string | null>;
  agentMessageCount: number;
  workspaceRoot: string | null;
  /** The folder access and models for the shown mode have been read. */
  agentReady: boolean;
  modelReady: boolean;
  /** To the conversation shown. */
  sendToChat: (text: string) => void;
  sendToAgent: (text: string) => void;
  queueForChat: (convId: string, text: string) => void;
  queueForAgent: (convId: string, text: string) => void;
  stopChat: (convId: string) => void;
  stopAgent: () => void;
  putInBox: (convId: string, text: string) => void;
  /** Makes a project folder and has an agent start on it; the conversation, or why not. */
  startProject: (name: string, text: string) => Promise<{ convId: string } | { problem: string }>;
  /** The pill follows this conversation. */
  follow: (convId: string, text: string) => void;
  /** The pill says why nothing came of it. */
  failed: (message: string) => void;
  /** Nothing more to show in the pill. */
  done: () => void;
}

/** The project to go on with: the one last used, or else the one worked on most recently. */
function agentToUse(conversations: Conversation[], lastUsed: string | null): Conversation | null {
  const agents = conversations.filter((c) => c.mode === "agent" && c.workspaceRoot);
  return agents.find((c) => c.id === lastUsed)
    ?? agents.reduce<Conversation | null>((newest, c) => (!newest || c.updatedAt > newest.updatedAt ? c : newest), null);
}

/**
 * Sends what was said to Chats or Agents, whichever it is for
 * (lib/voice/target.ts), and shows that conversation. A working agent is never
 * stopped for it: questions go to Chats meanwhile, and more work waits its turn.
 */
export function useVoiceRequests(args: VoiceRequestsArgs) {
  // Said while the other kind was shown: goes out once its conversation is open.
  const waiting = useRef<{ convId: string; mode: ConversationMode; text: string; until: number; opened: boolean } | null>(null);
  const [, check] = useState(0);
  // Questions asked from Agents go on in one chat, not in whichever was open last.
  const voiceChatRef = useRef<string | null>(null);

  function sendWhenOpen(convId: string, mode: ConversationMode, text: string) {
    const next = { convId, mode, text, until: Date.now() + OPEN_MAX_MS, opened: false };
    waiting.current = next;
    window.setTimeout(() => { if (waiting.current === next) check((n) => n + 1); }, OPEN_MAX_MS + 50);
    args.follow(convId, text);
    args.openConversation(convId);
  }

  useEffect(() => {
    const w = waiting.current;
    if (!w) return;
    const late = Date.now() >= w.until;
    const shown = args.activeConversationId === w.convId && args.activeMode === w.mode;
    if (shown) w.opened = true;
    // Opened and left again, or never opened: kept for the user to send.
    if (late || (w.opened && !shown)) {
      waiting.current = null;
      args.putInBox(w.convId, w.text);
      problem(i18n.t("voiceRequests.notSent"));
      return;
    }
    if (!shown || !args.modelReady) return;
    if (w.mode === "agent") {
      const root = args.conversations.find((c) => c.id === w.convId)?.workspaceRoot ?? null;
      if (args.lastAgentConvIdRef.current !== w.convId || !args.agentReady || !sameRoot(args.workspaceRoot, root)) return;
    }
    waiting.current = null;
    if (w.mode === "agent") args.sendToAgent(w.text);
    else args.sendToChat(w.text);
  });

  function problem(message: string) {
    args.failed(message);
    showNotice({ tone: "error", text: message });
  }

  function toChat(text: string) {
    const { activeConversationId, activeMode, conversations } = args;
    const shown = activeMode === "chat";
    let convId = shown ? activeConversationId : conversations.find((c) => c.id === voiceChatRef.current)?.id ?? null;
    if (!convId) {
      const conv = createConversation("New chat");
      args.setConversations((prev) => [...prev, conv]);
      convId = conv.id;
      voiceChatRef.current = convId;
      sendWhenOpen(convId, "chat", text);
      return;
    }
    voiceChatRef.current = convId;
    if (args.loadingConvIds.has(convId)) {
      args.follow(convId, text);
      args.queueForChat(convId, text);
      if (!shown) args.openConversation(convId);
    } else if (shown) {
      args.follow(convId, text);
      args.sendToChat(text);
    } else {
      sendWhenOpen(convId, "chat", text);
    }
  }

  function toAgent(text: string) {
    const { activeConversationId, activeMode, conversations, agentRunning } = args;
    const working = agentRunning ? args.lastAgentConvIdRef.current : null;
    if (working) {
      args.follow(working, text);
      args.queueForAgent(working, text);
      if (activeConversationId !== working) args.openConversation(working);
      return;
    }
    const shown = activeMode === "agent" ? conversations.find((c) => c.id === activeConversationId) : undefined;
    if (shown && args.workspaceRoot) {
      args.follow(shown.id, text);
      args.sendToAgent(text);
      return;
    }
    const conv = shown ?? agentToUse(conversations, args.lastAgentConvIdRef.current);
    if (conv?.workspaceRoot) {
      sendWhenOpen(conv.id, "agent", text);
      return;
    }
    // No project yet: the request waits in the box until the user has chosen a folder.
    const target = conv ?? createConversationWithMode("New agent", "agent");
    if (!conv) {
      args.setConversations((prev) => [...prev, target]);
      args.openConversation(target.id);
    }
    args.putInBox(target.id, text);
    problem(i18n.t("voiceRequests.noFolder"));
  }

  const startingRef = useRef(false);
  async function toNewProject(text: string) {
    const { activeMode, workspaceRoot, agentMessageCount, agentRunning } = args;
    if (agentRunning || startingRef.current) return problem(i18n.t("companion.build.marvenBusy"));
    // A folder was just opened for it.
    if (activeMode === "agent" && workspaceRoot && agentMessageCount === 0) return toAgent(text);
    startingRef.current = true;
    const started = await args.startProject(projectNameFor(text), text).catch(() => ({ problem: i18n.t("voiceRequests.noProject") }));
    startingRef.current = false;
    if ("problem" in started) problem(started.problem);
    else args.follow(started.convId, text);
  }

  return function sendVoiceRequest(text: string) {
    if (!text) return;
    const { activeConversationId, activeMode, loadingConvIds } = args;
    if (isStopCommand(text)) {
      // What's shown first, then whatever else is working.
      const chat = [activeConversationId, voiceChatRef.current].find((id) => id && loadingConvIds.has(id));
      if (chat && (activeMode === "chat" || !args.agentRunning)) { args.done(); return args.stopChat(chat); }
      if (args.agentRunning) { args.done(); return args.stopAgent(); }
      if (parseCommand(text).type === null) return args.done(); // nothing to stop
    }
    const target = voiceTarget(text, {
      mode: activeMode,
      project: !!args.conversations.find((c) => c.id === args.lastAgentConvIdRef.current)?.workspaceRoot,
    });
    if (target === "chat") toChat(text);
    else if (target === "agent") toAgent(text);
    else void toNewProject(text);
  };
}
