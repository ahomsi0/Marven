import { useEffect, useRef, useState } from "react";
import { loadProfile, PROFILE_CHANGED_EVENT, type UserProfile } from "@/lib/userProfile";
import type { ScopedMemories } from "@/lib/chatPrompt";
import { MEMORY_CHANGED_EVENT, MEMORY_SAVED_EVENT } from "@/lib/memoryEvents";

interface ProfileAndMemoriesArgs {
  workspaceRoot: string | null;
  activeConversationId: string | null;
}

/**
 * The user's profile and the memories that apply to the open folder and
 * conversation, refreshed when Settings, the memory toast or the agent
 * change them.
 */
export function useProfileAndMemories({ workspaceRoot, activeConversationId }: ProfileAndMemoriesArgs) {
  // ─── User profile + memories (declared early for useAgentStream) ─────────
  const [userProfile, setUserProfile] = useState<UserProfile | null | undefined>(undefined);
  const [memories, setMemories] = useState<ScopedMemories>({
    global: [],
    project: [],
    conversation: [],
    legacy: [],
  });
  const memoriesFetchSeqRef = useRef(0);

  // Settings → Profile saves your name and picture; show them everywhere at once.
  useEffect(() => {
    const onProfileChanged = () => setUserProfile(loadProfile());
    window.addEventListener(PROFILE_CHANGED_EVENT, onProfileChanged);
    return () => window.removeEventListener(PROFILE_CHANGED_EVENT, onProfileChanged);
  }, []);

  // Settings → Memory, the toast's Undo and the agent's remember tool change
  // memory outside this component; bump a tick so the effect below refetches.
  const [memoryRefreshTick, setMemoryRefreshTick] = useState(0);
  useEffect(() => {
    const bump = () => setMemoryRefreshTick((n) => n + 1);
    window.addEventListener(MEMORY_CHANGED_EVENT, bump);
    window.addEventListener(MEMORY_SAVED_EVENT, bump);
    return () => {
      window.removeEventListener(MEMORY_CHANGED_EVENT, bump);
      window.removeEventListener(MEMORY_SAVED_EVENT, bump);
    };
  }, []);

  useEffect(() => {
    // Sequence guard: if the deps change again before the fetch resolves, the
    // stale response must not overwrite the newer conversation's memories.
    const requestId = ++memoriesFetchSeqRef.current;
    const params = new URLSearchParams();
    if (workspaceRoot) params.set("workspaceRoot", workspaceRoot);
    if (activeConversationId) params.set("conversationId", activeConversationId);
    const qs = params.toString();
    fetch(`/api/memory${qs ? `?${qs}` : ""}`)
      .then((r) => r.json())
      .then((data) => {
        if (requestId !== memoriesFetchSeqRef.current) return;
        const scopes = data?.scopes ?? {};
        setMemories((prev) => ({
          ...prev,
          global: Array.isArray(scopes.global) ? scopes.global : [],
          project: Array.isArray(scopes.project) ? scopes.project : [],
          conversation: Array.isArray(scopes.conversation) ? scopes.conversation : [],
        }));
      })
      .catch(() => {});
  }, [workspaceRoot, activeConversationId, memoryRefreshTick]);

  return { userProfile, setUserProfile, memories, setMemories };
}
