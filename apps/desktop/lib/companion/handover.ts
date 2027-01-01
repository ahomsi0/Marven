// What Mini Me leaves for Marven's own window, so that his chats show up in
// Chats and the sites he builds in Agents. Both windows share localStorage: he
// writes his chats (and project threads, lib/companion/project.ts), Marven
// writes what it has taken. Pure, so it can be unit-tested.

import { THREADS_KEY, type ThreadMessage } from "@/lib/companion/project";

export const CHATS_KEY = "marven-companion-chats";
export const TAKEN_KEY = "marven-companion-taken";
/** Marven normally takes a chat at once; more than this wait only while its window is closed. */
export const CHAT_LIMIT = 20;
const MAX_CONTENT = 20_000;

/** The localStorage keys that mean there may be something new from him. */
export const HANDOVER_KEYS: readonly string[] = [CHATS_KEY, THREADS_KEY];

export interface ChatMessage extends ThreadMessage {
  /** When it was said (ms since epoch). */
  at: number;
}

/** One conversation with him: from opening his box to closing it. */
export interface CompanionChat {
  id: string;
  messages: ChatMessage[];
}

export const newChatId = (now: number = Date.now()) => `minime-chat-${now.toString(36)}`;
/** Messages are numbered within their chat, so a message says which chat it is from. */
export const chatMessageId = (chatId: string, n: number) => `${chatId}-${n}`;
export const chatIdOf = (messageId: string | undefined): string | null =>
  /^(minime-chat-[a-z0-9]+)-\d+$/.exec(messageId ?? "")?.[1] ?? null;

function readJson(storage: Pick<Storage, "getItem">, key: string): unknown {
  try {
    return JSON.parse(storage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

function isChatMessage(value: unknown): value is ChatMessage {
  const m = value as Partial<ChatMessage> | null;
  return !!m && typeof m.id === "string" && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && typeof m.at === "number";
}

/** His chats, oldest first. */
export function loadChats(storage: Pick<Storage, "getItem">): CompanionChat[] {
  const raw = readJson(storage, CHATS_KEY);
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((c: Partial<CompanionChat> | null) =>
    c && typeof c.id === "string" && Array.isArray(c.messages) ? [{ id: c.id, messages: c.messages.filter(isChatMessage) }] : []);
}

/** Saves a chat as it is now, and drops the ones Marven has taken whole. */
export function saveChat(storage: Pick<Storage, "getItem" | "setItem">, chat: CompanionChat): void {
  const { last } = loadTaken(storage);
  const waiting = loadChats(storage).filter((c) => c.id !== chat.id && c.messages.length > 0 && last[c.id] !== c.messages[c.messages.length - 1].id);
  const messages = chat.messages.map((m) => ({ ...m, content: m.content.slice(0, MAX_CONTENT) }));
  try {
    storage.setItem(CHATS_KEY, JSON.stringify([...waiting, { ...chat, messages }].slice(-CHAT_LIMIT)));
  } catch {
    /* quota errors are non-fatal */
  }
}

/** What Marven has taken over so far. */
export interface Taken {
  /** The sidebar folder made for him. */
  folder?: string;
  /** The last message taken, by chat id or project folder. */
  last: Record<string, string>;
  /** The conversation it went into, by the same. */
  into: Record<string, string>;
}

const strings = (value: unknown): Record<string, string> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).filter((e): e is [string, string] => typeof e[1] === "string"))
    : {};

export function loadTaken(storage: Pick<Storage, "getItem">): Taken {
  const raw = readJson(storage, TAKEN_KEY) as Partial<Taken> | null;
  return { ...(typeof raw?.folder === "string" ? { folder: raw.folder } : {}), last: strings(raw?.last), into: strings(raw?.into) };
}

export function saveTaken(storage: Pick<Storage, "setItem">, taken: Taken): void {
  try {
    storage.setItem(TAKEN_KEY, JSON.stringify(taken));
  } catch {
    /* quota errors are non-fatal */
  }
}

/** Which message of these was the last one taken, if any. */
export const lastTaken = (messages: { id: string }[], taken: Taken): string | undefined =>
  Object.values(taken.last).find((id) => messages.some((m) => m.id === id));

/** The messages after the last one taken: all of them if that one is no longer there. */
export function notTaken<T extends { id: string }>(messages: T[], last: string | undefined): T[] {
  return messages.slice(messages.findIndex((m) => m.id === last) + 1);
}

/** Without a request at the end that he is still working on. */
export function answered<T extends { role: string }>(messages: T[]): T[] {
  return messages.slice(0, messages.findLastIndex((m) => m.role === "assistant") + 1);
}
