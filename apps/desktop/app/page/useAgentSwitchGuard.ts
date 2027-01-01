import { useLayoutEffect, useState, type MutableRefObject } from "react";
import type { Conversation, ConversationMode } from "@/types";
import i18n from "@/lib/i18n";
import type { Setter } from "./chatHelpers";

interface AgentSwitchGuardArgs {
  conversations: Conversation[];
  setActiveConversationId: Setter<string | null>;
  agentRunningRef: MutableRefObject<boolean>;
  /** The conversation the agent works in. */
  lastAgentConvIdRef: MutableRefObject<string | null>;
}

/**
 * Only one agent runs at a time, and showing another agent conversation stops
 * it (useAgentSessionSync), so that is asked first. Chats can be opened freely.
 */
export function useAgentSwitchGuard({ conversations, setActiveConversationId, agentRunningRef, lastAgentConvIdRef }: AgentSwitchGuardArgs) {
  const [question, setQuestion] = useState<{ name: string; open: () => void } | null>(null);
  const [handedOver, setHandedOver] = useState<string | null>(null);

  /** Runs `open`, which shows conversation `id` (null: a new one), once it may. */
  function beforeOpening(id: string | null, mode: ConversationMode | undefined, open: () => void) {
    const running = agentRunningRef.current ? lastAgentConvIdRef.current : null;
    if (!running || mode !== "agent" || id === running) {
      open();
      return;
    }
    const name = conversations.find((c) => c.id === running)?.name || i18n.t("sidebar.untitled");
    setQuestion({ name, open });
  }

  /**
   * For Mini Me, which adds a conversation and opens it in one go: whether it
   * is a chat or an agent is known once it's in the list. Registered once, so
   * it reads only refs.
   */
  const openHandedOver: Setter<string | null> = (next) => {
    if (typeof next === "string" && agentRunningRef.current) setHandedOver(next);
    else setActiveConversationId(next);
  };
  useLayoutEffect(() => {
    if (!handedOver) return;
    setHandedOver(null);
    beforeOpening(handedOver, conversations.find((c) => c.id === handedOver)?.mode, () => setActiveConversationId(handedOver));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handedOver]);

  return {
    beforeOpening,
    openHandedOver,
    stopQuestion: question && {
      name: question.name,
      keep: () => setQuestion(null),
      stopAndOpen: () => {
        setQuestion(null);
        question.open();
      },
    },
  };
}
