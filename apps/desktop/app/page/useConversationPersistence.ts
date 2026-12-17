import { useCallback, useEffect, useRef, useState } from "react";
import type { Conversation } from "@/types";
import { saveConversations } from "@/lib/storage";
import { scheduleServerPush } from "@/lib/conversationSync";
import { STREAMING_LOCAL_SAVE_MS } from "./chatHelpers";

/**
 * Saves the conversation list whenever it changes: to localStorage (throttled
 * while a reply streams, flushed on the way out) and to the server database.
 * Returns the warning shown when localStorage is nearly full.
 */
export function useConversationPersistence(conversations: Conversation[]) {
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  // Skips the first persist effect run so the initial/loaded state isn't
  // re-written, but still lets an emptied list (last conversation deleted) save.
  const conversationsHydratedRef = useRef(false);

  // ─── Persist conversations on change ───────────────────────────────────────
  // localStorage writes are synchronous and serialize every conversation, so
  // while a reply streams they're throttled to one per second (trailing, latest
  // state wins) instead of one per token. Anything still pending is written on
  // the way out (pagehide / beforeunload) so a quit mid-reply loses nothing.
  const pendingLocalSaveRef = useRef<Conversation[] | null>(null);
  const localSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const writeConversationsLocally = useCallback((list: Conversation[]) => {
    const result = saveConversations(list);
    if (result.trimmed) {
      setStorageWarning(
        "Storage is nearly full — image and document attachments won't be saved across restarts. Older conversations still persist as text.",
      );
    }
  }, []);
  const flushLocalConversationSave = useCallback(() => {
    if (localSaveTimerRef.current) {
      clearTimeout(localSaveTimerRef.current);
      localSaveTimerRef.current = null;
    }
    const pending = pendingLocalSaveRef.current;
    pendingLocalSaveRef.current = null;
    if (pending) writeConversationsLocally(pending);
  }, [writeConversationsLocally]);
  useEffect(() => {
    window.addEventListener("pagehide", flushLocalConversationSave);
    window.addEventListener("beforeunload", flushLocalConversationSave);
    return () => {
      window.removeEventListener("pagehide", flushLocalConversationSave);
      window.removeEventListener("beforeunload", flushLocalConversationSave);
      flushLocalConversationSave();
    };
  }, [flushLocalConversationSave]);

  useEffect(() => {
    // Skip the first run (mount): it corresponds to the initial empty state and
    // the value just loaded from storage — persisting either is pointless, and
    // persisting the initial [] would wipe stored conversations before the load
    // effect applies them. After that, always persist — including an emptied
    // list, so deleting the last conversation actually sticks.
    if (!conversationsHydratedRef.current) {
      conversationsHydratedRef.current = true;
      return;
    }
    // Durable copy → SQLite (debounced, changed conversations only).
    // localStorage stays as the fast local snapshot; the server database
    // removes the ~5MB quota ceiling.
    scheduleServerPush(conversations);

    const streaming = conversations.some((c) => c.messages[c.messages.length - 1]?.isStreaming);
    if (streaming) {
      pendingLocalSaveRef.current = conversations;
      if (!localSaveTimerRef.current) {
        localSaveTimerRef.current = setTimeout(() => {
          localSaveTimerRef.current = null;
          const pending = pendingLocalSaveRef.current;
          pendingLocalSaveRef.current = null;
          if (pending) writeConversationsLocally(pending);
        }, STREAMING_LOCAL_SAVE_MS);
      }
      return;
    }
    pendingLocalSaveRef.current = conversations;
    flushLocalConversationSave();
  }, [conversations, writeConversationsLocally, flushLocalConversationSave]);

  return { storageWarning, setStorageWarning };
}
