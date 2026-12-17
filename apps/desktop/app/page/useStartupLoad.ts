import { useEffect, useRef, useState, type MutableRefObject } from "react";
import type { Conversation, ConversationFolder, CustomShortcut } from "@/types";
import {
  loadConversations,
  createConversation,
  loadCustomShortcuts,
  loadConversationFolders,
} from "@/lib/storage";
import { hydrateConversationsFromServer } from "@/lib/conversationSync";
import { loadProfile, loadMemories, type UserProfile } from "@/lib/userProfile";
import type { ScopedMemories } from "@/lib/chatPrompt";
import { createMessage, getGreeting, greetingLine, type Setter, type WeatherInfo } from "./chatHelpers";

interface StartupLoadArgs {
  conversationsRef: MutableRefObject<Conversation[]>;
  setConversations: Setter<Conversation[]>;
  setActiveConversationId: Setter<string | null>;
  setFolders: Setter<ConversationFolder[]>;
  setCustomShortcuts: Setter<CustomShortcut[]>;
  setUserProfile: Setter<UserProfile | null | undefined>;
  setMemories: Setter<ScopedMemories>;
}

/**
 * Everything loaded once when the page mounts: conversations (local, then
 * merged with the server copy), folders, shortcuts, profile, memories,
 * weather and battery, and the once-per-session greeting.
 */
export function useStartupLoad({
  conversationsRef,
  setConversations,
  setActiveConversationId,
  setFolders,
  setCustomShortcuts,
  setUserProfile,
  setMemories,
}: StartupLoadArgs) {
  // ─── Weather + battery ──────────────────────────────────────────────────────
  const [weather, setWeather] = useState<WeatherInfo | null>(null);
  const [battery, setBattery] = useState<number | null>(null);

  // ─── Greeting guard ─────────────────────────────────────────────────────────
  const hasGreetedRef = useRef(false);

  // ─── Load from localStorage on mount ───────────────────────────────────────
  useEffect(() => {
    const convs = loadConversations();
    setConversations(convs);
    if (convs.length > 0) {
      setActiveConversationId(convs[convs.length - 1].id);
    }
    // SQLite hydration: merge the durable server copy into the CURRENT list
    // (not the snapshot loaded above), so chats created, messages sent or the
    // greeting added while the request was in flight survive. Per-conversation
    // updatedAt comparison means newer edits on either side win.
    hydrateConversationsFromServer(convs)
      .then((apply) => {
        if (!apply) return;
        setConversations(apply);
        setActiveConversationId((cur) => {
          const merged = apply(conversationsRef.current);
          if (cur && merged.some((c) => c.id === cur)) return cur;
          return merged.length > 0 ? merged[merged.length - 1].id : cur;
        });
      })
      .catch(() => {});
    setFolders(loadConversationFolders());
    setCustomShortcuts(loadCustomShortcuts());

    const profile = loadProfile();
    setUserProfile(profile);
    setMemories((prev) => ({ ...prev, legacy: loadMemories() }));

    // Fetch weather
    fetch("/api/weather")
      .then((r) => r.json())
      .then((data) => {
        if (data.temp !== undefined) setWeather(data);
      })
      .catch(() => {});

    // Fetch battery
    fetch("/api/system?action=battery")
      .then((r) => r.json())
      .then((data) => {
        if (data.battery !== undefined) setBattery(data.battery);
      })
      .catch(() => {});

    // Startup greeting (once per session, not per remount)
    if (profile?.name && !sessionStorage.getItem('marven_greeted')) {
      sessionStorage.setItem('marven_greeted', '1');
      hasGreetedRef.current = true;
      const tod = getGreeting();
      const greetingText = greetingLine(tod, profile.name);
      setTimeout(() => {
        setConversations((prev) => {
          const convs2 = prev.length > 0 ? prev : [createConversation("greeting")];
          const targetId = prev.length > 0 ? prev[prev.length - 1].id : convs2[0].id;
          if (prev.length === 0) setActiveConversationId(convs2[0].id);
          const target = convs2.find((c) => c.id === targetId);
          if (target?.messages.some((message) => message.role === "assistant" && message.content === greetingText)) {
            return prev;
          }
          const greeting = createMessage("assistant", greetingText);
          return convs2.map((c) =>
            c.id === targetId ? { ...c, messages: [...c.messages, greeting], updatedAt: new Date().toISOString() } : c
          );
        });
      }, 300);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { weather, battery, hasGreetedRef };
}
