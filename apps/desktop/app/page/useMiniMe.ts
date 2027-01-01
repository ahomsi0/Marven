import type { useDrafts } from "./useDrafts";
import { useEffect, useRef, useState, type MutableRefObject } from "react";
import type { AgentMessage, AgentSafetyProfile, Conversation, ConversationMode, ToolCallState, WorkspaceFile } from "@/types";
import { createConversation, createConversationWithMode } from "@/lib/storage";
import { getWakeWordOn } from "@/lib/voice/wakeSetting";
import { isWorkspaceTrusted, setWorkspaceTrusted } from "@/lib/workspaceTrust";
import { findSiteEntry } from "@/lib/siteEntry";
import { workspacePreviewUrl } from "@/lib/previewUrl";
import { waitingCall } from "@/lib/pendingApproval";
import { autostartDecision, type PendingAutostart } from "@/lib/companion/autostart";
import type { AgentWaiting } from "@/lib/companion/bridge";
import { openSettingsPage } from "@/lib/settingsNav";
import type { useAgentStream } from "@/hooks/useAgentStream";
import { AUTOSTART_TIMEOUT_MS, createMessage, type Setter } from "./chatHelpers";

interface MiniMeWakeHandoverArgs {
  wakeEnabledNowRef: MutableRefObject<boolean>;
  toggleWakeWordRef: MutableRefObject<() => void>;
  restoreWakeRef: MutableRefObject<boolean>;
  companionListensRef: MutableRefObject<boolean>;
}

/**
 * While Mini Me is on screen and listening for "Hey Marven", the main
 * window's wake listener stands down; it comes back when Mini Me goes away.
 * Also turns "Hey Marven" back on at launch if it was left on.
 */
export function useMiniMeWakeHandover({
  wakeEnabledNowRef,
  toggleWakeWordRef,
  restoreWakeRef,
  companionListensRef,
}: MiniMeWakeHandoverArgs) {
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const electron = (window as any).marvenElectron;
    if (!electron?.onCompanionVisibility) return;
    void electron.companionStatus?.().then((st: { visible: boolean; wakeWord: boolean }) => {
      companionListensRef.current = !!st?.visible && !!st?.wakeWord;
    });
    return electron.onCompanionVisibility(({ visible, wakeWord }: { visible: boolean; wakeWord: boolean }) => {
      const companionListens = visible && wakeWord;
      companionListensRef.current = companionListens;
      if (companionListens && wakeEnabledNowRef.current) {
        restoreWakeRef.current = true;
        toggleWakeWordRef.current();
      } else if (!companionListens && restoreWakeRef.current) {
        restoreWakeRef.current = false;
        if (!wakeEnabledNowRef.current) toggleWakeWordRef.current();
      }
    });
  }, []);

  // Turn "Hey Marven" back on at launch if it was left on, unless Mini Me
  // is listening (then the main window takes over once Mini Me goes away).
  useEffect(() => {
    if (!getWakeWordOn()) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const electron = (window as any).marvenElectron;
    const companionListens: Promise<boolean> = electron?.companionStatus
      ? electron.companionStatus().then(
          (st: { visible?: boolean; wakeWord?: boolean }) => !!st?.visible && !!st?.wakeWord,
          () => false,
        )
      : Promise.resolve(false);
    let cancelled = false;
    void companionListens.then((miniMeListens) => {
      if (cancelled) return;
      if (miniMeListens) restoreWakeRef.current = true;
      else if (!wakeEnabledNowRef.current) toggleWakeWordRef.current();
    });
    return () => { cancelled = true; };
  }, []);
}

type AgentStream = ReturnType<typeof useAgentStream>;

// ─── Open a built website (index.html + its preview) ──
// "files": after the freshly switched-to folder has loaded (Mini Me hand-off
// of a finished project). "run": after the Agent run on it has finished
// (auto-started hand-off, the folder was empty). "now": immediately (the
// "Preview site" button). One shot each: the ref is cleared as it fires.
// Two phases because openFileTab / openPreviewTab both append to the tab
// list they closed over: the preview is opened on the render after the file.
type SiteOpen = {
  convId: string | null;
  root: string | null;
  gate: "files" | "run" | "now";
  filesAtQueue: WorkspaceFile[];
  ran: boolean;
  phase: "file" | "preview";
};

/** What the waiting call wants, for Mini Me's card (main checks it again on the way). */
export function agentWaitingFor(call: ToolCallState): AgentWaiting {
  const kind = call.tool === "run_command" ? "command" : call.tool === "write_file" || call.tool === "apply_patch" ? "change" : "other";
  return { kind, detail: String(call.args?.command ?? call.args?.path ?? call.browserApproval?.host ?? "") };
}

interface MiniMeHandoffArgs {
  conversationsRef: MutableRefObject<Conversation[]>;
  setConversations: Setter<Conversation[]>;
  activeConversationId: string | null;
  setActiveConversationId: Setter<string | null>;
  activeMode: ConversationMode;
  updateDraft: ReturnType<typeof useDrafts>["updateDraft"];
  agentMessagesByConvRef: MutableRefObject<Map<string, AgentMessage[]>>;
  lastAgentConvIdRef: MutableRefObject<string | null>;
  agentStreamLoadMessagesRef: MutableRefObject<AgentStream["loadMessages"]>;
  agentRunningRef: MutableRefObject<boolean>;
  agentStreamIsRunning: boolean;
  agentStreamMessages: AgentMessage[];
  agentStreamSend: AgentStream["send"];
  workspaceRoot: string | null;
  workspaceFiles: WorkspaceFile[];
  workspaceFilesRef: MutableRefObject<WorkspaceFile[]>;
  agentAccess: AgentSafetyProfile;
  agentSettingsLoaded: boolean;
  openFileTab: (rawPath: string) => void;
  openPreviewTab: (url: string) => void;
  autoRenameConversation: (convId: string, firstMessage: string) => void;
}

/**
 * Threads Mini Me hands over ("Open in Marven"): opening them as a chat or
 * Agent conversation, auto-starting a build request once the new
 * conversation has settled, and showing a built website when it's ready.
 * Returns `queueSiteOpen`, also used by the "Preview site" button.
 */
export function useMiniMeHandoff({
  conversationsRef,
  setConversations,
  activeConversationId,
  setActiveConversationId,
  activeMode,
  updateDraft,
  agentMessagesByConvRef,
  lastAgentConvIdRef,
  agentStreamLoadMessagesRef,
  agentRunningRef,
  agentStreamIsRunning,
  agentStreamMessages,
  agentStreamSend,
  workspaceRoot,
  workspaceFiles,
  workspaceFilesRef,
  agentAccess,
  agentSettingsLoaded,
  openFileTab,
  openPreviewTab,
  autoRenameConversation,
}: MiniMeHandoffArgs) {
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const electron = (window as any).marvenElectron;
    if (!electron?.onCompanionOpenThread) return;
    type HandOff = { id?: unknown; messages?: unknown; mode?: unknown; workspaceRoot?: unknown; autostart?: unknown };
    type HandOffAck = { ok: true } | { ok: false; reason: "busy" | "invalid" };
    const openThread = (payload: HandOff | null): HandOffAck => {
      const raw = payload?.messages;
      if (!Array.isArray(raw)) return { ok: false, reason: "invalid" };
      const messages = raw.filter(
        (m): m is { role: "user" | "assistant"; content: string; id?: string } =>
          !!m &&
          (m.role === "user" || m.role === "assistant") &&
          typeof m.content === "string" &&
          (m.id === undefined || typeof m.id === "string"),
      );
      if (messages.length === 0) return { ok: false, reason: "invalid" };
      if (payload?.mode === "agent" && typeof payload.workspaceRoot === "string" && payload.workspaceRoot) {
        // A project Mini Me built (main checked the folder is in the projects
        // folder): continue it here, on that folder, with the thread so far.
        // Nothing is sent; the user carries on from the input. With
        // `autostart` (main allows it only on a fresh such folder) the request
        // is sent for them instead.
        const root = payload.workspaceRoot;
        const request = messages.find((m) => m.role === "user")?.content ?? "Mini Me";
        if (payload.autostart === true) {
          // Never interrupt a running Agent (switching conversations would
          // abort it), and one auto-started hand-off at a time: Mini Me offers
          // to build it himself instead.
          if (agentRunningRef.current || pendingAutostartRef.current) return { ok: false, reason: "busy" };
          // "Open in Marven" on a build request: a fresh Agent conversation on
          // the new folder, and the request sent as if the user pressed Send
          // once the switch has settled (see the autostart effect below).
          setWorkspaceTrusted(root, true);
          const agentConv: Conversation = { ...createConversationWithMode("New agent", "agent"), workspaceRoot: root };
          agentMessagesByConvRef.current.set(agentConv.id, []);
          queueAutostart({ convId: agentConv.id, root, prompt: request });
          // ...and once that run has finished and left an index.html, show it.
          queueSiteOpen({ convId: agentConv.id, root, gate: "run" });
          setConversations((prev) => [...prev, agentConv]);
          setActiveConversationId(agentConv.id);
          return { ok: true };
        }
        // Back to the Agent conversation already on that folder (one per
        // project), adding the thread messages it doesn't have yet (by id); a
        // new conversation only if there's none. Never while the Agent runs:
        // switching conversations would abort it.
        if (agentRunningRef.current || pendingAutostartRef.current) return { ok: false, reason: "busy" };
        setWorkspaceTrusted(root, true);
        const incoming = messages.map(
          (m, i): AgentMessage => ({ id: m.id || `minime-${Date.now()}-${i}`, role: m.role, content: m.content }),
        );
        const existing = [...conversationsRef.current].reverse().find((c) => c.mode === "agent" && c.workspaceRoot === root);
        if (existing) {
          const have = agentMessagesByConvRef.current.get(existing.id) ?? [];
          const ids = new Set(have.map((m) => m.id));
          const merged = [...have, ...incoming.filter((m) => !ids.has(m.id))];
          agentMessagesByConvRef.current.set(existing.id, merged);
          if (lastAgentConvIdRef.current === existing.id) {
            // Already loaded (shown now, or the last Agent thread): update it in place.
            agentStreamLoadMessagesRef.current(merged);
          } else {
            // Show the site once the folder has loaded after the switch.
            queueSiteOpen({ convId: existing.id, root, gate: "files" });
          }
          setActiveConversationId(existing.id);
        } else {
          const agentConv: Conversation = { ...createConversationWithMode(request, "agent"), workspaceRoot: root };
          agentMessagesByConvRef.current.set(agentConv.id, incoming);
          // Show the finished site: once the folder has loaded, open its
          // index.html and the preview.
          queueSiteOpen({ convId: agentConv.id, root, gate: "files" });
          setConversations((prev) => [...prev, agentConv]);
          setActiveConversationId(agentConv.id);
        }
        return { ok: true };
      }
      if (payload?.mode === "agent") {
        // An Agent hand-off: a fresh Agent conversation with the request in the input.
        // Not sent: the user reviews it and presses send, so the Agent's approvals still apply.
        const request = [...messages].reverse().find((m) => m.role === "user")?.content ?? "";
        const agentConv = createConversationWithMode("New agent", "agent");
        setConversations((prev) => [...prev, agentConv]);
        setActiveConversationId(agentConv.id);
        updateDraft(agentConv.id, (draft) => ({ ...draft, text: request }));
        return { ok: true };
      }
      const firstUser = messages.find((m) => m.role === "user")?.content ?? "Mini Me";
      const conv: Conversation = {
        ...createConversation(firstUser),
        messages: messages.map((m) => createMessage(m.role, m.content)),
      };
      setConversations((prev) => [...prev, conv]);
      setActiveConversationId(conv.id);
      return { ok: true };
    };
    const offThread = electron.onCompanionOpenThread((payload: HandOff | null) => {
      const ack = openThread(payload);
      // Main waits for this before telling Mini Me the hand-off worked.
      if (typeof payload?.id === "string") electron.ackCompanionOpenThread?.({ id: payload.id, ...ack });
    });
    const offSettings = electron.onCompanionOpenSettings((payload: { page?: unknown } | null) => {
      const page = payload?.page;
      openSettingsPage({ page: page === "general" || page === "mini-me" ? page : "keys-ai" });
    });
    const offReview = electron.onCompanionReviewAgent?.(() => {
      if (lastAgentConvIdRef.current) setActiveConversationId(lastAgentConvIdRef.current);
    });
    return () => {
      offThread?.();
      offSettings?.();
      offReview?.();
    };
  }, []);

  // Mini Me's box says when the agent is waiting for an answer.
  const waiting = waitingCall(agentStreamMessages, agentStreamIsRunning);
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const electron = (window as any).marvenElectron;
    electron?.companionAgentWaiting?.(waiting ? agentWaitingFor(waiting) : null);
    // The call object is new on every stream event; its id says which one waits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting?.callId]);

  const pendingSiteRef = useRef<SiteOpen | null>(null);
  const [siteOpenTick, setSiteOpenTick] = useState(0);

  function queueSiteOpen(next: { convId: string | null; root: string | null; gate: SiteOpen["gate"] }) {
    pendingSiteRef.current = { ...next, filesAtQueue: workspaceFilesRef.current, ran: false, phase: "file" };
    setSiteOpenTick((n) => n + 1);
  }

  useEffect(() => {
    const p = pendingSiteRef.current;
    if (!p || !workspaceRoot || workspaceRoot !== p.root) return;
    if (activeMode !== "agent" || activeConversationId !== p.convId) return;
    if (p.phase === "preview") {
      pendingSiteRef.current = null;
      const entry = findSiteEntry(workspaceFiles);
      if (entry) openPreviewTab(workspacePreviewUrl(workspaceRoot, entry));
      return;
    }
    if (p.gate !== "now") {
      // Wait for the conversation switch to settle (it resets the tabs) and
      // for the folder's file list to be the freshly loaded one.
      if (lastAgentConvIdRef.current !== p.convId || workspaceFiles === p.filesAtQueue) return;
    }
    if (p.gate === "run") {
      if (agentStreamIsRunning) p.ran = true;
      if (!p.ran || agentStreamIsRunning) return;
    }
    if (!findSiteEntry(workspaceFiles)) {
      // A loaded folder without an index.html has nothing to show; only a
      // finished run may still produce one.
      if (p.gate !== "run") pendingSiteRef.current = null;
      return;
    }
    p.phase = "preview";
    openFileTab(findSiteEntry(workspaceFiles)!);
    setSiteOpenTick((n) => n + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteOpenTick, workspaceFiles, workspaceRoot, agentStreamIsRunning, activeConversationId, activeMode]);

  // ─── Mini Me hand-off that starts by itself ("Open in Marven" on a build) ──
  // The request waits here until the new conversation has fully settled, then
  // goes out through the same send the Send button uses. useAgentStream's send
  // closes over the render's provider / workspace / conversation / safety
  // profile, and the conversation-switch effect re-opens the workspace
  // asynchronously (aborting any run), so sending from the IPC handler would
  // use the previous conversation's values.
  const pendingAutostartRef = useRef<(PendingAutostart & { prompt: string }) | null>(null);
  const [autostartCheck, setAutostartCheck] = useState(0);

  function queueAutostart(next: { convId: string; root: string; prompt: string }) {
    const pending = { ...next, activated: false, expiresAt: Date.now() + AUTOSTART_TIMEOUT_MS };
    pendingAutostartRef.current = pending;
    // If the folder never opens (or something keeps running), stop waiting and
    // leave the request in the input instead, like the plain Agent hand-off.
    // (The timer only re-runs the effect; autostartDecision sees the expiry.)
    setTimeout(() => {
      if (pendingAutostartRef.current === pending) setAutostartCheck((n) => n + 1);
    }, AUTOSTART_TIMEOUT_MS + 50);
  }

  useEffect(() => {
    const pending = pendingAutostartRef.current;
    if (!pending) return;
    const decision = autostartDecision({
      pending,
      now: Date.now(),
      activeConversationId,
      lastAgentConvId: lastAgentConvIdRef.current,
      mode: activeMode,
      workspaceRoot,
      workspaceTrusted: agentAccess !== "read-only" && isWorkspaceTrusted(pending.root),
      settingsLoaded: agentSettingsLoaded,
      running: agentStreamIsRunning,
      messageCount: agentStreamMessages.length,
    });
    if (activeConversationId === pending.convId) pending.activated = true;
    if (decision === "wait") return;
    // Cleared before anything else, so a re-run of this effect (StrictMode,
    // the re-renders the send itself causes) can never send it twice.
    pendingAutostartRef.current = null;
    if (decision === "fallback") {
      // Never over what the user has typed meanwhile.
      updateDraft(pending.convId, (draft) => (draft.text ? draft : { ...draft, text: pending.prompt }));
    } else if (decision === "send") {
      autoRenameConversation(pending.convId, pending.prompt);
      void agentStreamSend(pending.prompt);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeConversationId, activeMode, workspaceRoot, agentAccess, agentSettingsLoaded, agentStreamIsRunning, agentStreamMessages.length, agentStreamSend, autostartCheck]);

  return { queueSiteOpen };
}
