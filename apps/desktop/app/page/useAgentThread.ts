import type { MutableRefObject } from "react";
import type { AgentMessage, TokenUsage } from "@/types";
import type { useAgentStream } from "@/hooks/useAgentStream";
import { loadAgentSessionsFile, saveAgentSessionsFile, upsertPersistedSession } from "@/lib/agentSession";
import i18n from "@/lib/i18n";
import { showUndo } from "@/lib/notices";
import { mergeUsage, zeroUsage, type Setter } from "./chatHelpers";
import type { useAgentSessionCache } from "./useAgentSessions";

interface AgentThreadArgs {
  activeConversationId: string | null;
  activeConversationIdRef: MutableRefObject<string | null>;
  cache: ReturnType<typeof useAgentSessionCache>;
  stream: Pick<
    ReturnType<typeof useAgentStream>,
    "messages" | "isRunning" | "send" | "stop" | "clearMessages" | "updateMessages" | "loadMessages"
  >;
  setAgentTokenUsage: Setter<TokenUsage>;
}

/** Clearing the shown agent thread and editing a message in it; both can be undone. */
export function useAgentThread({ activeConversationId, activeConversationIdRef, cache, stream, setAgentTokenUsage }: AgentThreadArgs) {
  const { agentMessagesByConvRef, agentUsageByConvRef, lastAgentConvIdRef } = cache;

  const usageOf = (convId: string) => agentUsageByConvRef.current.get(convId) ?? zeroUsage("estimated");

  function resetUsage(convId: string) {
    agentUsageByConvRef.current.set(convId, zeroUsage("estimated"));
    setAgentTokenUsage(zeroUsage("estimated"));
  }

  /** Changes the thread of a conversation that may not be the shown one any more. */
  function bringBack(convId: string, usage: TokenUsage, change: (current: AgentMessage[]) => AgentMessage[]) {
    if (lastAgentConvIdRef.current === convId) {
      stream.updateMessages(change);
    } else if (agentMessagesByConvRef.current.has(convId)) {
      const thread = change(agentMessagesByConvRef.current.get(convId)!);
      agentMessagesByConvRef.current.set(convId, thread);
      const file = loadAgentSessionsFile();
      if (file[convId]) saveAgentSessionsFile(upsertPersistedSession(file, convId, { ...file[convId], messages: thread }));
    } else {
      return; // the conversation was deleted meanwhile
    }
    const restored = mergeUsage(usage, usageOf(convId));
    agentUsageByConvRef.current.set(convId, restored);
    if (activeConversationIdRef.current === convId) setAgentTokenUsage(restored);
  }

  /** Empties the shown agent thread, offering to bring it back. */
  function clearAgentThread() {
    const convId = activeConversationId;
    if (!convId || stream.messages.length === 0) return;
    const cleared = stream.messages;
    const usage = usageOf(convId);
    stream.clearMessages();
    resetUsage(convId);
    // Anything said since the clear stays, after the restored thread.
    showUndo(i18n.t("cleared.agent"), () => bringBack(convId, usage, (current) => [...cleared, ...current]));
  }

  /** Sends a message again, usually with other words; it and what came after it can be brought back. */
  async function editAgentMessage(messageId: string, newContent: string) {
    const convId = activeConversationId;
    if (!convId || stream.isRunning) return;
    const before = stream.messages;
    const idx = before.findIndex((m) => m.id === messageId);
    const msg = before[idx];
    if (msg?.role !== "user") return;
    const trimmed = newContent.trim();
    if (!trimmed) return;
    const usage = usageOf(convId);
    const nextMessages = before.slice(0, idx);
    agentMessagesByConvRef.current.set(convId, nextMessages);
    stream.loadMessages(nextMessages);
    resetUsage(convId);
    const known = new Set(before.map((m) => m.id));
    // What the user has sent after the edited message since.
    const followUpAt = (thread: AgentMessage[]) => {
      const sent = thread.filter((m) => m.role === "user" && !known.has(m.id));
      // Shortening a long thread may have dropped the edited message itself.
      const next = sent[0]?.content === trimmed ? sent[1] : sent[0];
      return next ? thread.indexOf(next) : -1;
    };
    showUndo(i18n.t("undo.agentEdit"), () => {
      const followedUp = followUpAt(agentMessagesByConvRef.current.get(convId) ?? []) !== -1;
      if (!followedUp && lastAgentConvIdRef.current === convId) {
        stream.stop();
        stream.clearMessages(); // and the new run's error
      }
      bringBack(convId, usage, (current) => {
        const at = followUpAt(current);
        return at === -1 ? before : [...before, ...current.slice(at)];
      });
    });
    // Pass the truncated thread explicitly — the load above hasn't rendered
    // yet, so send must not build (or condense) the turn from the old thread.
    await stream.send(trimmed, { attachments: msg.attachments ?? [], baseMessages: nextMessages });
  }

  return { clearAgentThread, editAgentMessage };
}
