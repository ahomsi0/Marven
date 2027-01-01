import { useEffect, useRef, useState, type MutableRefObject } from "react";
import type { Conversation, ConversationMode } from "@/types";
import i18n from "@/lib/i18n";
import { projectNameFor } from "@/lib/companion/brain";
import { parseCommand } from "@/lib/commandParser";
import { sameRoot } from "@/lib/editorBuffers";
import { showNotice } from "@/lib/notices";
import { createConversation, createConversationWithMode } from "@/lib/storage";
import { isStopCommand } from "@/lib/voice/stopCommand";
import { isShortAnswer, voiceTarget } from "@/lib/voice/target";
import { LAST_AGENT_KEY, type Setter } from "./chatHelpers";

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
  /** The agent is waiting for an answer on its card. */
  agentAsks: boolean;
  /** To the chat shown. `justOpened`: for this request, so what's in its message box stays there. */
  sendToChat: (convId: string, text: string, justOpened: boolean) => void;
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

/** The project to go on with: the one shown last, the one last worked in, or else the newest of the user's own. */
function agentToUse(conversations: Conversation[], shownLast: string | null, usedLast: string | null): Conversation | null {
  const agents = conversations.filter((c) => c.mode === "agent" && c.workspaceRoot && !c.origin);
  return agents.find((c) => c.id === shownLast)
    ?? agents.find((c) => c.id === usedLast)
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

  /** The one waiting isn't sent any more: it's kept for the user to send. */
  function keepWaiting(): boolean {
    const w = waiting.current;
    waiting.current = null;
    if (w) args.putInBox(w.convId, w.text);
    return !!w;
  }

  function sendWhenOpen(convId: string, mode: ConversationMode, text: string) {
    if (keepWaiting()) showNotice({ tone: "error", text: i18n.t("voiceRequests.notSent") });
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
    // Opened and left again, or never opened.
    if (late || (w.opened && !shown)) {
      keepWaiting();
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
    else args.sendToChat(w.convId, w.text, true);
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
      args.sendToChat(convId, text, false);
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
    const conv = shown ?? agentToUse(conversations, args.lastAgentConvIdRef.current, localStorage.getItem(LAST_AGENT_KEY));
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
  /** Nothing was made, and the words stay: in the message box that is there. */
  function notStarted(message: string, text: string) {
    let convId = args.activeConversationId;
    if (!convId) {
      const conv = createConversation("New chat");
      args.setConversations((prev) => [...prev, conv]);
      args.openConversation(conv.id);
      convId = conv.id;
    }
    args.putInBox(convId, text);
    problem(message);
  }

  async function toNewProject(text: string) {
    const { activeMode, workspaceRoot, agentMessageCount, agentRunning } = args;
    if (agentRunning || startingRef.current) return notStarted(i18n.t("companion.build.marvenBusy"), text);
    // A folder was just opened for it.
    if (activeMode === "agent" && workspaceRoot && agentMessageCount === 0) return toAgent(text);
    startingRef.current = true;
    const started = await args.startProject(projectNameFor(text), text).catch(() => ({ problem: i18n.t("voiceRequests.noProject") }));
    startingRef.current = false;
    if ("problem" in started) notStarted(started.problem, text);
    else args.follow(started.convId, text);
  }

  return function sendVoiceRequest(text: string) {
    if (!text) return;
    const { activeConversationId, activeMode, loadingConvIds } = args;
    if (isStopCommand(text)) {
      if (keepWaiting()) return args.done();
      // What's shown first, then whatever else is working.
      const chat = [activeConversationId, voiceChatRef.current].find((id) => id && loadingConvIds.has(id));
      if (chat && (activeMode === "chat" || !args.agentRunning)) { args.done(); return args.stopChat(chat); }
      if (args.agentRunning) {
        args.done();
        // "Never mind" takes back what was just said, not work going on out of sight.
        if (activeMode === "agent" || /^(?:please\s+)?(?:stop|halt|abort)\b(?!\s+talking)/i.test(text.trim())) args.stopAgent();
        return;
      }
      if (parseCommand(text).type === null) return args.done(); // nothing to stop
    }
    // Queued, a "yes" would only start another run later; and a misheard one must not approve anything.
    if (args.agentAsks && activeMode === "agent" && isShortAnswer(text)) return problem(i18n.t("voiceRequests.agentAsks"));
    const target = voiceTarget(text, {
      mode: activeMode,
      project: !!args.conversations.find((c) => c.id === args.lastAgentConvIdRef.current)?.workspaceRoot,
    });
    if (target === "chat") toChat(text);
    else if (target === "agent") toAgent(text);
    else void toNewProject(text);
  };
}
