import { useCallback, useRef } from "react";
import type { AIProvider, Conversation, ConversationFolder, ConversationMode, Message, TokenUsage } from "@/types";
import {
  saveConversations,
  createConversation,
  createConversationWithMode,
  saveConversationFolders,
  createConversationFolder,
} from "@/lib/storage";
import {
  attachPendingVersion,
  branchThread,
  switchVersion,
  type PendingVersion,
} from "@/lib/messageVersions";
import i18n from "@/lib/i18n";
import { putBack, showNotice, showUndo } from "@/lib/notices";
import { createMessage, mergeUsage, zeroUsage, type Setter } from "./chatHelpers";

interface ConversationActionsArgs {
  conversations: Conversation[];
  folders: ConversationFolder[];
  setConversations: Setter<Conversation[]>;
  activeConversationId: string | null;
  setActiveConversationId: Setter<string | null>;
  activeConversation: Conversation | null;
  activeMode: ConversationMode;
  isLoading: boolean;
  setFolders: Setter<ConversationFolder[]>;
  setChatTokenUsage: Setter<TokenUsage>;
}

/**
 * Changes to the conversation list and its messages: adding / updating
 * messages, creating, renaming, pinning and clearing conversations, folders,
 * message versions and branches.
 */
export function useConversationActions({
  conversations,
  folders,
  setConversations,
  activeConversationId,
  setActiveConversationId,
  activeConversation,
  activeMode,
  isLoading,
  setFolders,
  setChatTokenUsage,
}: ConversationActionsArgs) {
  // ─── Helpers to mutate conversation messages ────────────────────────────────
  const upsertConversation = useCallback(
    (convId: string, updater: (conv: Conversation) => Conversation) => {
      setConversations((prev) =>
        prev.map((c) => (c.id === convId ? updater(c) : c))
      );
    },
    []
  );

  // Edit / retry in progress, by conversation: the next user message added to
  // that conversation becomes a new version of the message being replaced.
  const pendingVersionsRef = useRef<Map<string, PendingVersion>>(new Map());

  function addMessageToConversation(convId: string, message: Message, stamped?: { provider: AIProvider; model: string }) {
    // Read now, not inside the updater: the updater may run after the edit
    // handler has already settled and cleared the pending version.
    const pending = message.role === "user" ? pendingVersionsRef.current.get(convId) : undefined;
    if (pending) pendingVersionsRef.current.delete(convId);
    upsertConversation(convId, (conv) => ({
      ...conv,
      messages: [
        ...conv.messages,
        pending && conv.messages.length === pending.index ? attachPendingVersion(message, pending) : message,
      ],
      updatedAt: new Date().toISOString(),
      ...(stamped ?? {}),
    }));
  }

  function updateLastAssistantMessage(convId: string, updater: (msg: Message) => Message) {
    upsertConversation(convId, (conv) => {
      const msgs = [...conv.messages];
      for (let i = msgs.length - 1; i >= 0; i--) {
        if (msgs[i].role === "assistant") {
          msgs[i] = updater(msgs[i]);
          break;
        }
      }
      return { ...conv, messages: msgs, updatedAt: new Date().toISOString() };
    });
  }

  function updateMessageContent(convId: string, messageId: string, content: string) {
    upsertConversation(convId, (conv) => ({
      ...conv,
      messages: conv.messages.map((m) => (m.id === messageId ? { ...m, content } : m)),
      updatedAt: new Date().toISOString(),
    }));
  }

  // Stop a streaming message for good: keep it (no spinner) if it has text,
  // drop it if it's still empty so no blank bubble gets saved.
  function finalizeStreamingMessage(convId: string, messageId: string, content?: string) {
    upsertConversation(convId, (conv) => {
      const target = conv.messages.find((m) => m.id === messageId);
      if (!target) return conv;
      const text = content ?? target.content;
      const messages = text.trim()
        ? conv.messages.map((m) => (m.id === messageId ? { ...m, content: text, isStreaming: false } : m))
        : conv.messages.filter((m) => m.id !== messageId);
      return { ...conv, messages, updatedAt: new Date().toISOString() };
    });
  }

  // ─── Ensure active conversation exists ────────────────────────────────────
  /** Without a first message the new conversation is named by the user's first one. */
  function ensureActiveConversation(firstMessage = "New chat", mode: ConversationMode = "chat"): string {
    if (activeConversationId) return activeConversationId;
    const conv = mode === "agent"
      ? createConversationWithMode(firstMessage, "agent")
      : createConversation(firstMessage);
    setConversations((prev) => [...prev, conv]);
    setActiveConversationId(conv.id);
    return conv.id;
  }

  function autoRenameConversation(convId: string, firstMessage: string) {
    setConversations((prev) =>
      prev.map((c) => {
        if (c.id !== convId) return c;
        // Chats Marven opened with a greeting or a notice used to be named after it.
        const placeholder = c.name === "New chat" || c.name === "New agent"
          || (["greeting", "voice", "help", "briefing"].includes(c.name) && !c.messages.some((m) => m.role === "user"));
        const name = firstMessage.replace(/\s+/g, " ").trim().slice(0, 35).trim();
        return placeholder && name ? { ...c, name } : c;
      })
    );
  }

  // ─── Token accounting ──────────────────────────────────────────────────────
  function addChatTokens(convId: string, usage: TokenUsage | undefined) {
    if (!usage) return;
    let nextUsage = zeroUsage(usage.source ?? "actual");
    upsertConversation(convId, (conv) => {
      nextUsage = mergeUsage(conv.tokenUsage, {
        ...usage,
        source: usage.source ?? "actual",
        contextTokens: usage.contextTokens ?? usage.promptTokens,
      });
      return {
        ...conv,
        tokenUsage: nextUsage,
      };
    });
    if (activeConversationId === convId && activeMode === "chat") {
      setChatTokenUsage(nextUsage);
    }
  }

  // ─── Conversation management ───────────────────────────────────────────────
  function handleNewChat() {
    const conv = createConversation("New chat");
    setConversations((prev) => [...prev, conv]);
    setActiveConversationId(conv.id);
  }

  function handleNewAgent() {
    const conv = createConversationWithMode("New agent", "agent");
    setConversations((prev) => [...prev, conv]);
    setActiveConversationId(conv.id);
  }

  function handlePinConversation(id: string, pinned: boolean) {
    upsertConversation(id, (conv) => ({ ...conv, pinned }));
  }

  function handleRenameConversation(id: string, name: string) {
    const trimmed = name.trim();
    if (!trimmed) return; // an empty name keeps the old one
    upsertConversation(id, (conv) => ({ ...conv, name: trimmed }));
  }

  const handleCreateFolder = useCallback(() => {
    const folder = createConversationFolder("New folder");
    setFolders((prev) => {
      const next = [...prev, folder];
      saveConversationFolders(next);
      return next;
    });
  }, []);

  const handleRenameFolder = useCallback((id: string, name: string) => {
    setFolders((prev) => {
      const next = prev.map((f) => (f.id === id ? { ...f, name: name.trim() || f.name } : f));
      saveConversationFolders(next);
      return next;
    });
  }, []);

  const handleDeleteFolder = useCallback((id: string) => {
    const index = folders.findIndex((f) => f.id === id);
    if (index === -1) return;
    const folder = folders[index];
    const inside = new Set(conversations.filter((c) => c.folderId === id).map((c) => c.id));
    // Remove folderId from conversations belonging to this folder
    setConversations((prev) => {
      const next = prev.map((c) => (c.folderId === id ? { ...c, folderId: null } : c));
      saveConversations(next);
      return next;
    });
    setFolders((prev) => {
      const next = prev.filter((f) => f.id !== id);
      saveConversationFolders(next);
      return next;
    });
    showUndo(i18n.t("undo.deleted", { name: folder.name }), () => {
      setFolders((prev) => {
        const next = prev.some((f) => f.id === id) ? prev : putBack(prev, index, folder);
        saveConversationFolders(next);
        return next;
      });
      // Chats moved to another folder since stay there.
      setConversations((prev) => prev.map((c) => (inside.has(c.id) && !c.folderId ? { ...c, folderId: id } : c)));
    });
  }, [conversations, folders]);

  const handleMoveConversation = useCallback((convId: string, folderId: string | null) => {
    setConversations((prev) => {
      const next = prev.map((c) => (c.id === convId ? { ...c, folderId } : c));
      saveConversations(next);
      return next;
    });
  }, []);

  /** Empties the shown chat, offering to bring it back. */
  function handleClearChat() {
    if (!activeConversationId || !activeConversation || activeConversation.messages.length === 0) return;
    const convId = activeConversationId;
    // A reply cut off by the clear must not come back still "typing".
    const cleared = activeConversation.messages.map((m) => (m.isStreaming ? { ...m, isStreaming: false } : m));
    const usage = activeConversation.tokenUsage ?? zeroUsage("actual");
    upsertConversation(convId, (conv) => ({
      ...conv,
      messages: [],
      tokenUsage: zeroUsage("actual"),
      updatedAt: new Date().toISOString(),
    }));
    setChatTokenUsage(zeroUsage("actual"));
    showNotice({
      text: i18n.t("cleared.chat"),
      action: {
        label: i18n.t("cleared.undo"),
        // Anything said since the clear stays, after the restored messages.
        run: () => upsertConversation(convId, (conv) => ({
          ...conv,
          messages: [...cleared, ...conv.messages],
          tokenUsage: conv.messages.length ? mergeUsage(usage, conv.tokenUsage ?? zeroUsage("actual")) : usage,
          updatedAt: new Date().toISOString(),
        })),
      },
    });
  }

  /** Show another version of an edited / retried message. */
  function handleSwitchVersion(userMessageId: string, target: number) {
    if (!activeConversationId || isLoading) return;
    upsertConversation(activeConversationId, (c) => {
      const messages = switchVersion(c.messages, userMessageId, target);
      return messages === c.messages ? c : { ...c, messages, updatedAt: new Date().toISOString() };
    });
  }

  /** Start a new chat holding the visible thread up to and including `messageId`. */
  function handleBranchFromMessage(messageId: string) {
    if (!activeConversation || activeConversation.mode === "agent") return;
    const thread = branchThread(activeConversation.messages, messageId, () => createMessage("user", "").id);
    if (!thread) return;
    const base = createConversation(activeConversation.name);
    const conv: Conversation = {
      ...base,
      name: i18n.t("versions.branchName", { name: activeConversation.name || i18n.t("sidebar.untitled") }),
      messages: thread,
      provider: activeConversation.provider,
      model: activeConversation.model,
      systemPrompt: activeConversation.systemPrompt,
      folderId: activeConversation.folderId ?? null,
    };
    setConversations((prev) => [...prev, conv]);
    setActiveConversationId(conv.id);
  }

  return {
    upsertConversation,
    pendingVersionsRef,
    addMessageToConversation,
    updateLastAssistantMessage,
    updateMessageContent,
    finalizeStreamingMessage,
    ensureActiveConversation,
    autoRenameConversation,
    addChatTokens,
    handleNewChat,
    handleNewAgent,
    handlePinConversation,
    handleRenameConversation,
    handleCreateFolder,
    handleRenameFolder,
    handleDeleteFolder,
    handleMoveConversation,
    handleClearChat,
    handleSwitchVersion,
    handleBranchFromMessage,
  };
}
