import { useRef, useState, type MutableRefObject } from "react";
import type {
  AIProvider,
  ChatRequest,
  Conversation,
  ConversationMode,
  CustomShortcut,
  DocAttachment,
  ImageAttachment,
  Message,
  MessageErrorKind,
  TokenUsage,
} from "@/types";
import type { UserProfile } from "@/lib/userProfile";
import type { useAgentStream } from "@/hooks/useAgentStream";
import { parseCommand } from "@/lib/commandParser";
import {
  ChatStreamInterruptedError,
  chatErrorMessage,
  failedReplyKind,
  providerErrorKind,
  providerErrorMessage,
  readChatReply,
} from "@/lib/chatErrors";
import { parseChatStream } from "@/lib/chatStream";
import { getSystemPrompt } from "@/lib/systemPrompt";
import { parseRememberCommand } from "@/lib/memoryHelpers";
import { parseTimer, detectClipboardAction, clipboardPrompt } from "@/lib/chatIntents";
import { buildSystemPrompt, type ScopedMemories } from "@/lib/chatPrompt";
import { dispatchMemorySaved } from "@/lib/memoryEvents";
import { notifyUser } from "@/lib/notify";
import { showNotice } from "@/lib/notices";
import i18n from "@/lib/i18n";
import {
  beginNewVersion,
  settlePendingVersion,
  userIndexBefore,
  type PendingVersion,
} from "@/lib/messageVersions";
import {
  SCREEN_RE,
  WEATHER_RE,
  buildHistory,
  createMessage,
  openUrl,
  zeroUsage,
  type ChatSendOptions,
  type Setter,
  type WeatherInfo,
} from "./chatHelpers";

type ScreenAnswer = "send" | "without" | "cancel";

/** A message that asks about the screen, waiting for the user to allow the picture. */
export interface ScreenPrompt {
  provider: AIProvider;
  model: string;
  settle: (answer: ScreenAnswer) => void;
}

interface ChatSendArgs {
  activeConversationId: string | null;
  activeConversation: Conversation | null;
  activeMode: ConversationMode;
  messages: Message[];
  isLoading: boolean;
  setInput: Setter<string>;
  chatSendsRef: MutableRefObject<Map<string, AbortController>>;
  setLoadingConvIds: Setter<ReadonlySet<string>>;
  provider: AIProvider;
  selectedModel: string;
  workspaceRoot: string | null;
  memories: ScopedMemories;
  setMemories: Setter<ScopedMemories>;
  userProfile: UserProfile | null | undefined;
  weather: WeatherInfo | null;
  customShortcuts: CustomShortcut[];
  chatAttachments: ImageAttachment[];
  setChatAttachments: Setter<ImageAttachment[]>;
  chatDocs: DocAttachment[];
  setChatDocs: Setter<DocAttachment[]>;
  agentStreamIsRunning: boolean;
  agentStreamSend: ReturnType<typeof useAgentStream>["send"];
  pendingVersionsRef: MutableRefObject<Map<string, PendingVersion>>;
  upsertConversation: (convId: string, updater: (conv: Conversation) => Conversation) => void;
  addMessageToConversation: (convId: string, message: Message, stamped?: { provider: AIProvider; model: string }) => void;
  updateLastAssistantMessage: (convId: string, updater: (msg: Message) => Message) => void;
  updateMessageContent: (convId: string, messageId: string, content: string) => void;
  finalizeStreamingMessage: (convId: string, messageId: string, content?: string) => void;
  ensureActiveConversation: (firstMessage: string, mode?: ConversationMode) => string;
  autoRenameConversation: (convId: string, firstMessage: string) => void;
  addChatTokens: (convId: string, usage: TokenUsage | undefined) => void;
  speakReply: (text: string) => void;
  /** A reply failed; its notice is already in the conversation. */
  onReplyFailed?: (convId: string) => void;
}

/**
 * Sending a chat message and getting the reply: the client-side shortcuts
 * (memory, weather, clipboard, timers, commands), asking for the screen, the streamed model
 * reply, stopping it, and editing / retrying a message as a new version.
 */
export function useChatSend({
  activeConversationId,
  activeConversation,
  activeMode,
  messages,
  isLoading,
  setInput,
  chatSendsRef,
  setLoadingConvIds,
  provider,
  selectedModel,
  workspaceRoot,
  memories,
  setMemories,
  userProfile,
  weather,
  customShortcuts,
  chatAttachments,
  setChatAttachments,
  chatDocs,
  setChatDocs,
  agentStreamIsRunning,
  agentStreamSend,
  pendingVersionsRef,
  upsertConversation,
  addMessageToConversation,
  updateLastAssistantMessage,
  updateMessageContent,
  finalizeStreamingMessage,
  ensureActiveConversation,
  autoRenameConversation,
  addChatTokens,
  speakReply,
  onReplyFailed,
}: ChatSendArgs) {
  const [screenPrompt, setScreenPrompt] = useState<ScreenPrompt | null>(null);
  const askingScreenRef = useRef<ScreenPrompt | null>(null);

  function askForScreen(target: { provider: AIProvider; model: string }): Promise<ScreenAnswer> {
    askingScreenRef.current?.settle("cancel"); // one question at a time
    return new Promise((resolve) => {
      const prompt: ScreenPrompt = {
        ...target,
        settle: (answer) => {
          if (askingScreenRef.current === prompt) {
            askingScreenRef.current = null;
            setScreenPrompt(null);
          }
          resolve(answer);
        },
      };
      askingScreenRef.current = prompt;
      setScreenPrompt(prompt);
    });
  }

  /**
   * A picture of the screen for a message that asks about it, once the user
   * agrees: null to send the message without one, "cancel" to not send it.
   * It goes to the model that answers, so nothing is taken when that model
   * can't see images.
   */
  async function screenPicture(target: { provider: AIProvider; model: string }): Promise<ImageAttachment | null | "cancel"> {
    const failed = (text: string) => {
      showNotice({ tone: "error", text });
      speakReply(text);
      return "cancel" as const;
    };
    const vision = await fetch(`/api/models/capabilities?${new URLSearchParams(target)}`)
      .then((res) => res.json())
      .then((data: { vision?: unknown }) => data.vision === true)
      .catch(() => false);
    if (!vision) return failed(i18n.t("screen.noVision", { model: target.model }));
    const answer = await askForScreen(target);
    if (answer !== "send") return answer === "without" ? null : "cancel";
    try {
      const res = await fetch("/api/screen-capture", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      return res.ok && data.image ? (data.image as ImageAttachment) : failed(data.error ?? i18n.t("screen.failed"));
    } catch {
      return failed(i18n.t("screen.failed"));
    }
  }

  // ─── Core send logic ───────────────────────────────────────────────────────
  /** False when the user decided not to send it after all (the screen question). */
  async function sendMessage(text: string, opts?: ChatSendOptions): Promise<boolean> {
    if (!text || (opts?.convId ? chatSendsRef.current.has(opts.convId) : isLoading)) return true;
    // A retry, an edit or a queued message leaves what's being typed alone.
    if (!opts) setInput("");

    if (activeMode === "agent" && !opts?.convId) {
      if (!agentStreamIsRunning) {
        await agentStreamSend(text);
      }
      return true;
    }

    // "What's on my screen?": off with a custom system prompt, like the other
    // shortcuts. A message that brings its own pictures or files is about those.
    const files = [...(opts?.attachments ?? chatAttachments), ...(opts?.docs ?? chatDocs)];
    if (files.length === 0 && !getSystemPrompt().trim() && SCREEN_RE.test(text)) {
      const picture = await screenPicture({
        provider: opts?.modelOverride?.provider ?? provider,
        model: opts?.modelOverride?.model ?? selectedModel,
      });
      if (picture === "cancel") {
        if (!opts) setInput((typed) => typed || text); // a retry keeps its message in the chat
        return false;
      }
      if (picture) opts = { ...opts, attachments: [picture] };
    }

    const convId = opts?.convId ?? ensureActiveConversation(text);
    if (chatSendsRef.current.has(convId)) return true;

    // Every chat path runs inside this try/finally so an unexpected throw can
    // never leave the input disabled.
    const controller = new AbortController();
    chatSendsRef.current.set(convId, controller);
    setLoadingConvIds((prev) => new Set(prev).add(convId));
    try {
      await sendChatMessage(convId, text, controller.signal, opts);
    } finally {
      if (chatSendsRef.current.get(convId) === controller) chatSendsRef.current.delete(convId);
      setLoadingConvIds((prev) => {
        const next = new Set(prev);
        next.delete(convId);
        return next;
      });
    }
    return true;
  }

  /** Stop the reply streaming into the active conversation, keeping what arrived. */
  function handleStopChat() {
    if (!activeConversationId) return;
    chatSendsRef.current.get(activeConversationId)?.abort();
  }

  async function sendChatMessage(
    convId: string,
    text: string,
    signal: AbortSignal,
    opts?: ChatSendOptions,
  ) {
    // When the user has set a custom system prompt, ALL of the hardcoded
    // shortcut replies (weather/time/date/open-app/search/memory) are
    // disabled. Those paths return English literals that bypass the LLM and
    // therefore ignore the system prompt — which makes "answer only in
    // Arabic" silently break for voice queries like "what time is it".
    // Routing through the LLM is slightly slower but preserves the user's
    // language/persona preference.
    const customSystemPrompt = getSystemPrompt().trim();
    const useShortcuts = !customSystemPrompt;

    // History source for API calls. Callers that truncate the thread first
    // (edit / retry) pass the already-truncated messages explicitly — the
    // upsertConversation state update hasn't re-rendered into `messages` yet.
    const threadSource = opts?.messagesOverride ?? messages;

    // The model that answers this turn. "Retry with…" overrides it for one
    // reply only; the selected chat model (and the conversation's) stay put.
    const replyProvider = opts?.modelOverride?.provider ?? provider;
    const replyModel = opts?.modelOverride?.model ?? selectedModel;
    const stamp = opts?.modelOverride?.select
      ? { provider: replyProvider, model: replyModel }
      : { provider, model: selectedModel };

    const addFailure = (reply: string, error: MessageErrorKind) => {
      addMessageToConversation(convId, { ...createMessage("assistant", reply), provider: replyProvider, model: replyModel, error });
      onReplyFailed?.(convId);
    };

    // 0. "Remember that …" (before everything else)
    const remember = useShortcuts ? parseRememberCommand(text) : null;
    if (remember) {
      const memoryScope = "global";
      let saved = false;
      try {
        const res = await fetch("/api/memory", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            content: remember.memory,
            scope: memoryScope,
            workspaceRoot,
            conversationId: convId,
          }),
        });
        const data = await res.json().catch(() => ({}));
        saved = res.ok;
        if (res.ok && data?.scopes) {
          setMemories((prev) => ({
            ...prev,
            global: Array.isArray(data.scopes.global) ? data.scopes.global : prev.global,
            project: Array.isArray(data.scopes.project) ? data.scopes.project : prev.project,
            conversation: Array.isArray(data.scopes.conversation) ? data.scopes.conversation : prev.conversation,
          }));
        }
        // "Remembered: …" toast with Undo / Manage (MemoryToast).
        if (res.ok && typeof data?.entry?.id === "string") {
          dispatchMemorySaved({
            scope: memoryScope,
            text: typeof data.entry.text === "string" ? data.entry.text : remember.memory,
            id: data.entry.id,
            workspaceRoot,
            conversationId: convId,
          });
        }
      } catch {
        // saved stays false
      }
      if (!remember.more) {
        addMessageToConversation(convId, createMessage("user", text), stamp);
        const reply = saved
          ? `Got it. I'll remember that ${remember.memory}.`
          : "I couldn't save that to memory, so I won't remember it. Try again, or add it in Settings → Memory.";
        addMessageToConversation(convId, createMessage("assistant", reply));
        speakReply(reply);
        return;
      }
      // The message goes on after what to remember: answer that part too.
      if (!saved) showNotice({ tone: "error", text: i18n.t("chat.memoryNotSaved") });
    }

    // 0b. Weather detection
    if (useShortcuts && WEATHER_RE.test(text)) {
      addMessageToConversation(convId, createMessage("user", text), stamp);
      if (weather) {
        const reply = `It's currently ${weather.temp}°${weather.unit ?? "C"} and ${weather.description.toLowerCase()} in ${weather.city}.`;
        addMessageToConversation(convId, createMessage("assistant", reply));
        speakReply(reply);
      } else {
        const reply = "I don't have weather data available right now.";
        addMessageToConversation(convId, createMessage("assistant", reply));
        speakReply(reply);
      }
      return;
    }

    // 1. Clipboard actions (client-side, before API)
    const clipAction = detectClipboardAction(text);
    if (clipAction) {
      try {
        const clipContent = await navigator.clipboard.readText();
        text = clipboardPrompt(clipAction, clipContent);
      } catch {
        // Clipboard read failed — proceed with original text
      }
    }

    // 2. Timer detection (client-side)
    const timerParsed = parseTimer(text);
    if (timerParsed) {
      const userMsg = createMessage("user", text);
      addMessageToConversation(convId, userMsg, stamp);

      const confirmMsg = createMessage("assistant", `Timer set for ${timerParsed.label}.`);
      addMessageToConversation(convId, confirmMsg);
      speakReply(confirmMsg.content);

      // Request notification permission if needed. Not awaited: the prompt can
      // sit open indefinitely and the send shouldn't stay "loading" meanwhile.
      if (typeof Notification !== "undefined" && Notification.permission === "default") {
        void Notification.requestPermission().catch(() => {});
      }

      setTimeout(() => {
        notifyUser("Marven", `Timer complete! (${timerParsed.label})`);
        const doneMsg = createMessage("assistant", `Timer complete! (${timerParsed.label})`);
        addMessageToConversation(convId, doneMsg);
        speakReply(doneMsg.content);
      }, timerParsed.ms);

      return;
    }

    // 3. Command detection (client-side shortcuts checked first). Skipped
    // entirely when a custom system prompt is set so the model can respond
    // in the user's preferred language / persona.
    const command = useShortcuts
      ? parseCommand(text, customShortcuts)
      : ({ type: null, payload: "" } as const);

    autoRenameConversation(convId, text);

    // Edit / retry resend the original turn's files, not whatever is staged.
    const turnDocs = opts?.docs ?? chatDocs;
    const turnAttachments = opts?.attachments ?? chatAttachments;

    const userMsg = createMessage("user", text);
    if (turnAttachments.length > 0) {
      userMsg.attachments = [...turnAttachments];
      if (!opts?.attachments) setChatAttachments([]);
    }
    if (turnDocs.length > 0) {
      userMsg.docs = [...turnDocs];
      if (!opts?.docs) setChatDocs([]);
    }
    addMessageToConversation(convId, userMsg, stamp);

    if (command.type !== null) {
      // ── Client-side commands (no server needed) ──────────────────────────
      if (command.type === "open-website") {
        openUrl(command.payload);
        const name = (() => {
          try { return new URL(command.payload).hostname.replace(/^www\./, ""); }
          catch { return command.payload; }
        })();
        const reply = `Opening ${name}.`;
        const assistantMsg = createMessage("assistant", reply);
        addMessageToConversation(convId, assistantMsg);
        speakReply(reply);
        return;
      }

      if (command.type === "google-search") {
        const encoded = encodeURIComponent(command.payload);
        openUrl(`https://www.google.com/search?q=${encoded}`);
        const reply = `Searching Google for "${command.payload}".`;
        const assistantMsg = createMessage("assistant", reply);
        addMessageToConversation(convId, assistantMsg);
        speakReply(reply);
        return;
      }

      if (command.type === "get-time") {
        const reply = `The current time is ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}.`;
        const assistantMsg = createMessage("assistant", reply);
        addMessageToConversation(convId, assistantMsg);
        speakReply(reply);
        return;
      }

      if (command.type === "get-date") {
        const reply = `Today is ${new Date().toLocaleDateString([], { weekday: "long", year: "numeric", month: "long", day: "numeric" })}.`;
        const assistantMsg = createMessage("assistant", reply);
        addMessageToConversation(convId, assistantMsg);
        speakReply(reply);
        return;
      }

      if (command.type === "open-app") {
        const appName = command.payload;
        const opened = await fetch("/api/system", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "open-app", payload: appName }),
        }).then((res) => res.ok, () => false);
        const reply = opened ? `Opening ${appName}.` : `I couldn't open ${appName}. Check that it's installed.`;
        addMessageToConversation(convId, createMessage("assistant", reply));
        speakReply(reply);
        return;
      }

      // ── Server-side commands (macOS system calls) ────────────────────────
      try {
        const history = buildHistory([...threadSource, userMsg]);
        const body: ChatRequest = {
          messages: history,
          model: replyModel,
          provider: replyProvider,
          systemPrompt: (() => {
            const base = buildSystemPrompt(userProfile?.name ?? null, memories, { actions: useShortcuts && "chat" });
            const extra = getSystemPrompt().trim();
            return extra ? `${base}\n\n---\n\nAdditional instructions:\n${extra}` : base;
          })(),
          allowCommands: useShortcuts,
          commandText: text,
        };
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal,
        });
        const data = await readChatReply(res);
        speakReply(data.reply);
        if (data.failed) {
          addFailure(data.reply, failedReplyKind(data.reply));
          return;
        }
        const assistantMsg = { ...createMessage("assistant", data.reply), provider: replyProvider, model: replyModel };
        addMessageToConversation(convId, assistantMsg);

        // Auto-copy fixed grammar result
        if (clipAction === "fix-grammar") {
          await navigator.clipboard.writeText(data.reply).catch(() => {});
        }
      } catch (error) {
        if (signal.aborted) return; // stopped by the user
        console.error("[Marven] chat request failed:", error);
        addFailure(chatErrorMessage(error), "other");
      }
      return;
    }

    // 4. AI response (streamed for every provider; JSON for errors the route
    // catches before streaming starts, e.g. a missing API key)
    let streamingMsgId: string | null = null;
    try {
      const history = buildHistory([...threadSource, userMsg]);
      const body: ChatRequest = {
        messages: history,
        model: replyModel,
        provider: replyProvider,
        systemPrompt: (() => {
          const base = buildSystemPrompt(userProfile?.name ?? null, memories, { actions: useShortcuts && "chat" });
          const extra = getSystemPrompt().trim();
          // User-supplied instructions go FIRST and are repeated at the END for
          // weaker models — small LLMs anchor on the start and end of context.
          return extra
            ? `### PRIORITY INSTRUCTIONS (always follow these):\n${extra}\n\n---\n\n${base}\n\n---\n\nREMINDER: ${extra}`
            : base;
        })(),
        allowCommands: useShortcuts,
        commandText: text,
      };

      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal,
      });

      const contentType = res.headers.get("content-type") ?? "";

      if (contentType.includes("text/plain")) {
        // ── Streaming response ──
        const streamingMsg = { ...createMessage("assistant", "", true), provider: replyProvider, model: replyModel };
        addMessageToConversation(convId, streamingMsg);
        streamingMsgId = streamingMsg.id;

        const reader = res.body?.getReader();
        if (!reader) throw new ChatStreamInterruptedError();

        const dec = new TextDecoder();
        let raw = "";
        let shownText = "";
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            raw += dec.decode(value, { stream: true });
            const { text: partial } = parseChatStream(raw);
            if (partial !== shownText) {
              shownText = partial;
              updateMessageContent(convId, streamingMsg.id, partial);
            }
          }
        } catch (readErr) {
          if (signal.aborted) throw readErr; // Stop — handled below
          // The 200 had already arrived, so this is a dropped connection
          // mid-reply, not "couldn't reach the server".
          throw new ChatStreamInterruptedError(readErr);
        }
        raw += dec.decode();

        const { text: fullText, usage, error: streamError } = parseChatStream(raw, true);
        finalizeStreamingMessage(convId, streamingMsg.id, fullText);
        streamingMsgId = null;

        if (usage) {
          addChatTokens(convId, {
            promptTokens: usage.prompt_tokens,
            completionTokens: usage.completion_tokens,
            totalTokens: usage.total_tokens,
            source: "actual",
          });
        }

        if (streamError) {
          // The provider failed after the response started; any partial reply
          // stays above, the explanation goes in its own message.
          const errMsg = providerErrorMessage(streamError);
          addFailure(errMsg, providerErrorKind(streamError));
          speakReply(errMsg);
          return;
        }

        // Auto-copy fixed grammar
        if (clipAction === "fix-grammar" && fullText) {
          await navigator.clipboard.writeText(fullText).catch(() => {});
        }

        speakReply(fullText);
      } else {
        // ── JSON response (route errors before streaming, e.g. missing key) ──
        const data = await readChatReply(res);
        if (data.failed) {
          addFailure(data.reply, failedReplyKind(data.reply));
          speakReply(data.reply);
          return;
        }
        const assistantMsg = { ...createMessage("assistant", data.reply), provider: replyProvider, model: replyModel };
        addMessageToConversation(convId, assistantMsg);
        addChatTokens(convId, data.usage ? { ...data.usage, source: "actual" } : undefined);

        if (clipAction === "fix-grammar") {
          await navigator.clipboard.writeText(data.reply).catch(() => {});
        }
        speakReply(data.reply);
      }
    } catch (error) {
      // Keep whatever had streamed in (or drop the empty bubble), no spinner.
      if (streamingMsgId) finalizeStreamingMessage(convId, streamingMsgId);
      if (signal.aborted) return; // stopped by the user — not an error
      console.error("[Marven] chat request failed:", error);
      const errMsg = chatErrorMessage(error);
      addFailure(errMsg, "other");
      speakReply(errMsg);
    }
  }

  /**
   * Resend the user message at `userIndex` (edited text for an edit, the same
   * text for a retry) as a new version: the old branch is kept on the message
   * and can be switched back to.
   */
  async function resendAsNewVersion(userIndex: number, text: string, opts?: Pick<ChatSendOptions, "modelOverride">) {
    if (!activeConversationId || !activeConversation) return;
    const convId = activeConversationId;
    const original = activeConversation.messages[userIndex];
    if (!original || original.role !== "user") return;
    const pending = beginNewVersion(activeConversation.messages, userIndex);
    // Snapshot the truncated thread BEFORE the upsert — sendMessage below
    // would otherwise still see the pre-truncation render's `messages`.
    const truncated = activeConversation.messages.slice(0, userIndex);
    if (pending) pendingVersionsRef.current.set(convId, pending);
    upsertConversation(convId, (c) => {
      const curIdx = c.messages.findIndex((m) => m.id === original.id);
      if (curIdx === -1) return c;
      // Cut back to before the message; its branch lives on in `pending`.
      return {
        ...c,
        messages: c.messages.slice(0, curIdx),
        tokenUsage: zeroUsage("actual"),
        updatedAt: new Date().toISOString(),
      };
    });
    try {
      // sendMessage adds the user message fresh (as the new version) and gets the reply
      await sendMessage(text, {
        messagesOverride: truncated,
        attachments: original.attachments ?? [],
        docs: original.docs ?? [],
        ...opts,
      });
    } finally {
      if (pending) {
        pendingVersionsRef.current.delete(convId);
        // If the send bailed before adding the message, restore the old branch.
        upsertConversation(convId, (c) => {
          const messages = settlePendingVersion(c.messages, pending);
          return messages === c.messages ? c : { ...c, messages, updatedAt: new Date().toISOString() };
        });
      }
    }
  }

  async function handleEditMessage(messageId: string, newContent: string) {
    if (!activeConversationId || isLoading || !activeConversation) return;
    const idx = activeConversation.messages.findIndex((m) => m.id === messageId);
    if (idx === -1 || newContent.trim() === activeConversation.messages[idx].content.trim()) return;
    await resendAsNewVersion(idx, newContent);
  }

  /** Regenerate a reply — with the selected model, or another one (for this reply only, unless `select` is set). */
  async function handleRetryMessage(messageId: string, override?: ChatSendOptions["modelOverride"]) {
    if (!activeConversationId || isLoading || !activeConversation) return;
    const idx = activeConversation.messages.findIndex((m) => m.id === messageId);
    if (idx === -1) return;
    // The user message this reply answers
    const userIdx = userIndexBefore(activeConversation.messages, idx);
    if (userIdx === -1) return;
    const userContent = activeConversation.messages[userIdx].content;
    if (!userContent) return;
    await resendAsNewVersion(userIdx, userContent, override ? { modelOverride: override } : undefined);
  }

  return { sendMessage, handleStopChat, handleEditMessage, handleRetryMessage, screenPrompt };
}
