import { useEffect, useRef, useState, type MutableRefObject } from "react";
import type { Conversation, ConversationMode } from "@/types";
import i18n from "@/lib/i18n";
import { projectNameFor } from "@/lib/companion/brain";
import { parseCommand } from "@/lib/commandParser";
import { sameRoot } from "@/lib/editorBuffers";
import { showNotice } from "@/lib/notices";
import { createConversation, createConversationWithMode } from "@/lib/storage";
import type { useModelQuestion } from "@/hooks/useModelQuestion";
import type { ModelKind, ModelPick } from "@/lib/usableModels";
import { detectClipboardAction, parseTimer } from "@/lib/chatIntents";
import { approvalAnswer } from "@/lib/voice/answers";
import { isStopCommand } from "@/lib/voice/stopCommand";
import { isShortAnswer, voiceTarget, type VoiceTarget } from "@/lib/voice/target";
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
  /** The agent is waiting for an answer: passes it on. */
  answerAgent: ((accept: boolean, saidAt: number) => void) | null;
  /** "Which model should I use?" */
  models: Pick<ReturnType<typeof useModelQuestion>, "ask" | "heard" | "isOpen" | "drop">;
  pickModel: (kind: ModelKind, pick: ModelPick) => void;
  /**
   * To the chat shown. What is in its message box: "heard" is these words, and
   * files that go along; "asked" has the files, and words of the user's own
   * that stay (the model was asked about first); "opened" all stays.
   */
  sendToChat: (convId: string, text: string, box: "heard" | "asked" | "opened") => void;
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
  const waiting = useRef<{
    convId: string; mode: ConversationMode; text: string; until: number; opened: boolean;
    /** The model picked for it, until it is set: opening a conversation brings its own back. */
    pick: ModelPick | null;
    /** It was open already: what's in its message box goes along. */
    here: boolean;
  } | null>(null);
  const [, check] = useState(0);
  // Questions asked from Agents go on in one chat, not in whichever was open last.
  const voiceChatRef = useRef<string | null>(null);
  // Conversations whose model was asked about; their next requests go on with it.
  const askedRef = useRef(new Set<string>());
  const settledRef = useRef(false);

  /** Agents share one model, so the others are asked about again. */
  function pickModel(kind: ModelKind, pick: ModelPick) {
    if (kind === "agent") for (const c of args.conversations) if (c.mode === "agent") askedRef.current.delete(c.id);
    args.pickModel(kind, pick);
  }

  function follow(convId: string, text: string) {
    if (settledRef.current) askedRef.current.add(convId);
    args.follow(convId, text);
  }

  /** The one waiting isn't sent any more: it's kept for the user to send. */
  function keepWaiting(): boolean {
    const w = waiting.current;
    waiting.current = null;
    if (w) args.putInBox(w.convId, w.text);
    return !!w;
  }

  function sendWhenOpen(convId: string, mode: ConversationMode, text: string, pick: ModelPick | null, here = false) {
    if (keepWaiting()) showNotice({ tone: "error", text: i18n.t("voiceRequests.notSent") });
    const next = { convId, mode, text, until: Date.now() + OPEN_MAX_MS, opened: false, pick, here };
    waiting.current = next;
    window.setTimeout(() => { if (waiting.current === next) check((n) => n + 1); }, OPEN_MAX_MS + 50);
    follow(convId, text);
    if (here) check((n) => n + 1);
    else args.openConversation(convId);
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
    if (!shown) return;
    if (w.pick) {
      const { pick } = w;
      w.pick = null;
      pickModel(w.mode, pick);
      askedRef.current.add(w.convId);
      check((n) => n + 1);
      return;
    }
    if (!args.modelReady) return;
    if (w.mode === "agent" && !w.here) {
      const root = args.conversations.find((c) => c.id === w.convId)?.workspaceRoot ?? null;
      if (args.lastAgentConvIdRef.current !== w.convId || !args.agentReady || !sameRoot(args.workspaceRoot, root)) return;
    }
    waiting.current = null;
    if (w.mode === "agent") args.sendToAgent(w.text);
    else args.sendToChat(w.convId, w.text, w.here ? "asked" : "opened");
  });

  function problem(message: string) {
    args.failed(message);
    showNotice({ tone: "error", text: message });
  }

  /** `aim`: the conversation it was said for, whichever is open by now; "new": none that was there. */
  function toChat(text: string, pick: ModelPick | null, aim: string | null) {
    const { activeConversationId, activeMode, conversations } = args;
    const own = still(voiceChatRef.current);
    let convId = aim === "new" ? own : aim ?? (activeMode === "chat" ? activeConversationId : own);
    const shown = activeMode === "chat" && convId === activeConversationId;
    if (!convId) {
      const conv = createConversation("New chat");
      args.setConversations((prev) => [...prev, conv]);
      convId = conv.id;
      voiceChatRef.current = convId;
      sendWhenOpen(convId, "chat", text, pick);
      return;
    }
    voiceChatRef.current = convId;
    if (args.loadingConvIds.has(convId)) {
      follow(convId, text);
      args.queueForChat(convId, text);
      if (!shown) args.openConversation(convId);
    } else if (shown && !pick) {
      follow(convId, text);
      args.sendToChat(convId, text, "heard");
    } else {
      sendWhenOpen(convId, "chat", text, pick, shown);
    }
  }

  function toAgent(text: string, pick: ModelPick | null, aim: string | null) {
    const { activeConversationId, activeMode, conversations, agentRunning } = args;
    const working = agentRunning ? args.lastAgentConvIdRef.current : null;
    // Another project's agent has started meanwhile.
    if (working && aim && aim !== working) return notStarted(i18n.t("companion.build.marvenBusy"), text, aim);
    if (working) {
      follow(working, text);
      args.queueForAgent(working, text);
      if (activeConversationId !== working) args.openConversation(working);
      return;
    }
    const aimed = aim ? conversations.find((c) => c.id === aim) : undefined;
    const shown = activeMode === "agent" && (!aimed || aim === activeConversationId) ? conversations.find((c) => c.id === activeConversationId) : undefined;
    if (shown && args.workspaceRoot) {
      if (pick) return sendWhenOpen(shown.id, "agent", text, pick, true);
      follow(shown.id, text);
      args.sendToAgent(text);
      return;
    }
    const conv = shown ?? aimed ?? agentToUse(conversations, args.lastAgentConvIdRef.current, localStorage.getItem(LAST_AGENT_KEY));
    if (conv?.workspaceRoot) {
      sendWhenOpen(conv.id, "agent", text, pick);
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
  function notStarted(message: string, text: string, aim: string | null = null, replaced = false) {
    // (voiceChatRef: one just made for the request that took this one's place.)
    let convId = aim ?? args.activeConversationId ?? (replaced ? voiceChatRef.current : null);
    if (!convId) {
      const conv = createConversation("New chat");
      args.setConversations((prev) => [...prev, conv]);
      args.openConversation(conv.id);
      convId = conv.id;
      voiceChatRef.current = convId;
    }
    args.putInBox(convId, text);
    // The pill shows the request that took its place.
    if (replaced) showNotice({ tone: "error", text: message });
    else problem(message);
  }

  async function toNewProject(text: string, pick: ModelPick | null, aim: string | null) {
    const { activeMode, workspaceRoot, agentMessageCount, agentRunning } = args;
    if (agentRunning || startingRef.current) return notStarted(i18n.t("companion.build.marvenBusy"), text);
    // A folder was just opened for it.
    if ((aim && aim !== "new") || (!aim && activeMode === "agent" && workspaceRoot && agentMessageCount === 0)) return toAgent(text, pick, aim);
    if (pick) pickModel("agent", pick);
    startingRef.current = true;
    const started = await args.startProject(projectNameFor(text), text).catch(() => ({ problem: i18n.t("voiceRequests.noProject") }));
    startingRef.current = false;
    if ("problem" in started) notStarted(started.problem, text);
    else follow(started.convId, text);
  }

  /** `settled`: the model for it is known, so the conversation isn't asked about again. */
  function go(target: VoiceTarget, text: string, pick: ModelPick | null, settled = true, aimedAt: string | null = null) {
    settledRef.current = settled;
    const aim = aimedAt === "new" ? aimedAt : still(aimedAt);
    if (target === "chat") toChat(text, pick, aim);
    else if (target === "agent") toAgent(text, pick, aim);
    else void toNewProject(text, pick, aim);
  }
  const still = (id: string | null) => (args.conversations.some((c) => c.id === id) ? id : null);
  // An answer about the model comes some renders later.
  const latest = useRef({ go, notStarted, done: args.done, still });
  latest.current = { go, notStarted, done: args.done, still };

  /** Where the model in use matters: the conversation it is for, "new", or null when there is nothing to ask. */
  function askAbout(target: VoiceTarget, text: string): Conversation | "new" | null {
    const { activeConversationId, activeMode, conversations, loadingConvIds, agentRunning, workspaceRoot } = args;
    if (target === "chat") {
      // Done without a model.
      if (parseTimer(text) || detectClipboardAction(text) || parseCommand(text).type !== null) return null;
      const id = activeMode === "chat" ? activeConversationId : voiceChatRef.current;
      return id && loadingConvIds.has(id) ? null : conversations.find((c) => c.id === id) ?? "new";
    }
    if (agentRunning || startingRef.current) return null;
    const shown = activeMode === "agent" ? conversations.find((c) => c.id === activeConversationId) : undefined;
    if (shown && workspaceRoot && (target === "agent" || args.agentMessageCount === 0)) return shown;
    if (target === "new-project") return "new";
    const conv = shown ?? agentToUse(conversations, args.lastAgentConvIdRef.current, localStorage.getItem(LAST_AGENT_KEY));
    return conv?.workspaceRoot ? conv : null;
  }

  return function sendVoiceRequest(text: string, saidAt = Date.now()) {
    if (!text) return;
    const { activeConversationId, activeMode, loadingConvIds, models } = args;
    if (models.isOpen()) {
      if (models.heard(text)) return;
      models.drop();
    }
    if (args.answerAgent) {
      // A plain "yes" counts where the question is in front of the user: on the agent's card, or in the pill.
      const accept = approvalAnswer(text, activeMode === "agent" || !document.hasFocus());
      if (accept !== null) return args.answerAgent(accept, saidAt);
    }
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
    // Queued, "go on" would only start another run later.
    if (args.answerAgent && activeMode === "agent" && isShortAnswer(text)) return problem(i18n.t("voiceRequests.agentAsks"));
    const target = voiceTarget(text, {
      mode: activeMode,
      project: !!args.conversations.find((c) => c.id === args.lastAgentConvIdRef.current)?.workspaceRoot,
    });
    const about = askAbout(target, text);
    if (!about || (about !== "new" && askedRef.current.has(about.id))) return go(target, text, null, !!about);
    const kind = target === "chat" ? "chat" : "agent";
    const aim = about === "new" ? null : about.id;
    // On screen the picker says which one is in use; another conversation brings its own.
    const own = about !== "new" && aim !== activeConversationId && about.provider && about.model ? { provider: about.provider, model: about.model } : undefined;
    void models.ask(kind, text, own).then((answer) => {
      if (answer === "cancelled") latest.current.done();
      else if (answer === "late" || answer === "replaced") latest.current.notStarted(i18n.t("voiceRequests.notSent"), text, latest.current.still(aim), answer === "replaced");
      else latest.current.go(target, text, answer.pick, true, aim ?? "new");
    });
  };
}
