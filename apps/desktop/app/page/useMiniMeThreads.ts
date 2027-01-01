import { useEffect, useRef, type MutableRefObject } from "react";
import type { AgentMessage, Conversation, ConversationFolder } from "@/types";
import { hydrateAgentSessions, loadAgentSessionsFile, saveAgentSessionsFile, upsertPersistedSession } from "@/lib/agentSession";
import {
  HANDOVER_KEYS, answered, chatIdOf, lastTaken, loadChats, loadTaken, notTaken, saveTaken, type Taken,
} from "@/lib/companion/handover";
import { readThreads, type ThreadMessage } from "@/lib/companion/project";
import { sameRoot } from "@/lib/editorBuffers";
import i18n from "@/lib/i18n";
import { createConversation, createConversationWithMode, createConversationFolder, saveConversationFolders } from "@/lib/storage";
import type { useAgentStream } from "@/hooks/useAgentStream";
import { createMessage, type Setter } from "./chatHelpers";
import type { useAgentSessionCache } from "./useAgentSessions";

type FromMiniMe = ThreadMessage & { at?: number };
/** Longer than a deleted conversation can be brought back with Undo. */
const UNDO_MS = 30_000;

interface MiniMeThreadsArgs {
  /** Conversations have been read, so what is missing really is missing. */
  ready: boolean;
  conversationsRef: MutableRefObject<Conversation[]>;
  setConversations: Setter<Conversation[]>;
  activeConversationId: string | null;
  foldersRef: MutableRefObject<ConversationFolder[]>;
  setFolders: Setter<ConversationFolder[]>;
  /** Chats a reply is on its way to. */
  loadingConvIds: ReadonlySet<string>;
  cache: Pick<ReturnType<typeof useAgentSessionCache>, "agentMessagesByConvRef" | "lastAgentConvIdRef">;
  agentRunningRef: MutableRefObject<boolean>;
  agentStreamIsRunning: boolean;
  agentStreamUpdateMessages: ReturnType<typeof useAgentStream>["updateMessages"];
}

/**
 * Mini Me's conversations in Marven: the sites he builds show up in Agents and
 * his chats in Chats, by themselves and in a folder of their own, without
 * opening them or bringing the window forward. Something the user deleted
 * stays deleted; only what he says after that comes in again.
 *
 * Returns the two ways in, also used when the user presses his "Open" buttons.
 */
export function useMiniMeThreads(args: MiniMeThreadsArgs) {
  const { conversationsRef, foldersRef, setFolders, agentRunningRef, agentStreamUpdateMessages } = args;
  const { agentMessagesByConvRef, lastAgentConvIdRef } = args.cache;
  const loadingRef = useRef(args.loadingConvIds);
  loadingRef.current = args.loadingConvIds;

  /** Also right away in the ref: the next one may come before the page renders. */
  function change(apply: (list: Conversation[]) => Conversation[]) {
    conversationsRef.current = apply(conversationsRef.current);
    args.setConversations(apply);
  }

  // One the user opens is theirs from then on, and can be the one shown at launch.
  const { activeConversationId, setConversations } = args;
  useEffect(() => {
    if (!conversationsRef.current.some((c) => c.id === activeConversationId && c.origin)) return;
    setConversations((list) => list.map((c) => (c.id === activeConversationId ? { ...c, origin: undefined } : c)));
  }, [activeConversationId, conversationsRef, setConversations]);

  /** His folder in the sidebar, made once: if the user deletes it, new ones go without. */
  function folderId(taken: Taken): string | null {
    const his = foldersRef.current.find((f) => f.id === taken.folder) ?? foldersRef.current.find((f) => f.origin === "mini-me");
    if (his) {
      taken.folder = his.id;
      return his.id;
    }
    if (taken.folder) return null;
    const folder: ConversationFolder = { ...createConversationFolder(i18n.t("sidebar.miniMe")), origin: "mini-me" };
    taken.folder = folder.id;
    foldersRef.current = [...foldersRef.current, folder];
    saveConversationFolders(foldersRef.current);
    setFolders((prev) => [...prev, folder]);
    return folder.id;
  }

  const missingSinceRef = useRef(new Map<string, number>());
  const recheckRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(recheckRef.current), []);
  /** Its conversation was deleted, maybe just now: with Undo it comes back, and a second one would split it. */
  function mayComeBack(key: string, taken: Taken): boolean {
    const since = missingSinceRef.current;
    const id = taken.into[key];
    if (!id || conversationsRef.current.some((c) => c.id === id)) {
      since.delete(key);
      return false;
    }
    if (!since.has(key)) {
      since.set(key, Date.now());
      clearTimeout(recheckRef.current);
      recheckRef.current = setTimeout(() => checkRef.current(), UNDO_MS + 100);
    }
    return Date.now() - since.get(key)! < UNDO_MS;
  }

  /** `opened`: the user opened it, so from now on it counts as theirs. */
  const touched = (c: Conversation, opened: boolean): Conversation =>
    ({ ...c, updatedAt: new Date().toISOString(), ...(opened ? { origin: undefined } : {}) });

  // Both get the whole thread or chat, and the part not taken before. A
  // conversation that is there gets only that part, so nothing the user removed
  // or asked again returns; so does a new one, unless the user opens it and
  // expects everything.

  /** Adds a project's messages to the agent conversation on its folder, or to a new one. Null: not now. */
  function takeSite(root: string, all: ThreadMessage[], fresh: ThreadMessage[], taken: Taken, opened = false): string | null {
    const onIt = conversationsRef.current.filter((c) => c.mode === "agent" && sameRoot(c.workspaceRoot, root));
    const existing = onIt.findLast((c) => agentMessagesByConvRef.current.get(c.id)?.some((m) => all.some((a) => a.id === m.id))) ?? onIt.at(-1);
    const incoming = opened && !existing ? all : fresh;
    const loaded = !!existing && lastAgentConvIdRef.current === existing.id;
    if (loaded && agentRunningRef.current) return null;
    const have = existing ? agentMessagesByConvRef.current.get(existing.id) ?? [] : [];
    const added = incoming
      .filter((m) => !have.some((h) => h.id === m.id))
      .map(({ id, role, content }): AgentMessage => ({ id, role, content }));
    if (existing && !added.length) {
      if (opened && existing.origin) change((list) => list.map((c) => (c.id === existing.id ? touched(c, true) : c)));
      return existing.id;
    }
    const request = incoming.find((m) => m.role === "user")?.content ?? i18n.t("sidebar.miniMe");
    const conv: Conversation = existing ?? {
      ...createConversationWithMode(request, "agent"),
      workspaceRoot: root,
      folderId: folderId(taken),
      ...(opened ? {} : { origin: "mini-me" }),
    };
    const messages = [...have, ...added];
    agentMessagesByConvRef.current.set(conv.id, messages);
    if (loaded) {
      // On screen, or the agent last shown: its own saving takes it from here.
      agentStreamUpdateMessages((now) => [...now, ...added.filter((m) => !now.some((n) => n.id === m.id))]);
    } else {
      const file = loadAgentSessionsFile();
      const editor = file[conv.id] ?? { openTabs: [], activeTabIndex: -1, buffers: [] };
      saveAgentSessionsFile(upsertPersistedSession(file, conv.id, { ...editor, messages }));
    }
    change((list) => (existing ? list.map((c) => (c.id === conv.id ? touched(c, opened) : c)) : [...list, conv]));
    return conv.id;
  }

  /** Adds messages to the chat they belong to, or to a new one. Null: not now. */
  function takeChat(chatId: string, all: FromMiniMe[], fresh: FromMiniMe[], taken: Taken, opened = false): string | null {
    const existing = conversationsRef.current.find((c) => c.id === taken.into[chatId]);
    const incoming = opened && !existing ? all : fresh;
    if (existing && loadingRef.current.has(existing.id)) return opened ? existing.id : null;
    const add = (c: Conversation): Conversation => ({
      ...c,
      messages: [
        ...c.messages,
        ...incoming
          .filter((m) => !c.messages.some((h) => h.id === m.id))
          .map((m) => ({ ...createMessage(m.role, m.content), id: m.id, ...(m.at ? { timestamp: new Date(m.at) } : {}) })),
      ],
    });
    if (existing) {
      change((list) => list.map((c) => (c.id === existing.id ? touched(add(c), opened) : c)));
      return existing.id;
    }
    const conv = add({
      ...createConversation(incoming.find((m) => m.role === "user")?.content ?? i18n.t("sidebar.miniMe")),
      folderId: folderId(taken),
      ...(opened ? {} : { origin: "mini-me" }),
    });
    taken.into[chatId] = conv.id;
    change((list) => [...list, conv]);
    return conv.id;
  }

  const startedRef = useRef(false);
  async function takeAll() {
    await hydrateAgentSessions();
    // What he was working on when Marven last closed won't be finished: take it as it is.
    const finished = startedRef.current ? answered : <T,>(messages: T[]) => messages;
    const due = (() => {
      const { last } = loadTaken(localStorage);
      return Object.entries(readThreads(localStorage)).filter(([root, t]) => finished(notTaken(t.messages, last[root])).length > 0);
    })();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const electron = (window as any).marvenElectron;
    const folders: (string | null)[] = due.length ? (await electron?.companionProjectFolders?.(due.map(([root]) => root)).catch(() => [])) ?? [] : [];

    const taken = loadTaken(localStorage);
    due.forEach(([root, { messages }], i) => {
      const fresh = finished(notTaken(messages, taken.last[root]));
      // A folder that is gone has nothing to open.
      if (!folders[i] || !fresh.length || mayComeBack(root, taken)) return;
      const convId = takeSite(folders[i], messages, fresh, taken);
      if (!convId) return;
      missingSinceRef.current.delete(root);
      taken.last[root] = fresh[fresh.length - 1].id;
      taken.into[root] = convId;
    });
    const chats = loadChats(localStorage);
    for (const { id, messages } of chats) {
      const fresh = notTaken(messages, taken.last[id]);
      if (!fresh.length || mayComeBack(id, taken) || !takeChat(id, messages, fresh, taken)) continue;
      missingSinceRef.current.delete(id);
      taken.last[id] = fresh[fresh.length - 1].id;
    }
    const known = new Set([...Object.keys(readThreads(localStorage)), ...chats.map((c) => c.id)]);
    const only = (map: Record<string, string>) => Object.fromEntries(Object.entries(map).filter(([key]) => known.has(key)));
    saveTaken(localStorage, { ...taken, last: only(taken.last), into: only(taken.into) });
    startedRef.current = true;
  }

  // One at a time; what arrives meanwhile is looked at right after.
  const workRef = useRef<Promise<void>>(Promise.resolve());
  const waitingRef = useRef(false);
  const takeAllRef = useRef(takeAll);
  takeAllRef.current = takeAll;
  const check = () => {
    if (waitingRef.current) return;
    waitingRef.current = true;
    workRef.current = workRef.current.then(() => {
      waitingRef.current = false;
      return takeAllRef.current();
    }).catch((err) => console.warn("[Marven] Mini Me's conversations could not be read:", err));
  };

  const checkRef = useRef(check);
  checkRef.current = check;

  // At launch, and again once an agent or a reply that was in the way has finished.
  useEffect(() => {
    if (args.ready && !args.agentStreamIsRunning) check();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [args.ready, args.agentStreamIsRunning, args.loadingConvIds]);
  useEffect(() => {
    if (!args.ready) return;
    const onStorage = (e: StorageEvent) => {
      if (e.key && HANDOVER_KEYS.includes(e.key) && e.newValue) check();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [args.ready]);

  return {
    /** The conversation on a project he built, with everything in `messages`. */
    openSite(root: string, messages: ThreadMessage[]): string | null {
      const taken = loadTaken(localStorage);
      const id = takeSite(root, messages, notTaken(messages, lastTaken(messages, taken)), taken, true);
      saveTaken(localStorage, taken);
      return id;
    },
    /** The chat `messages` are from. Null when they don't say which. */
    openChat(messages: (Omit<ThreadMessage, "id"> & { id?: string })[]): string | null {
      const chatId = chatIdOf(messages[0]?.id);
      if (!chatId) return null;
      const taken = loadTaken(localStorage);
      const all = messages as ThreadMessage[];
      const id = takeChat(chatId, all, notTaken(all, lastTaken(all, taken)), taken, true);
      if (id && !loadingRef.current.has(id)) taken.last[chatId] = messages[messages.length - 1].id!;
      saveTaken(localStorage, taken);
      return id;
    },
  };
}
