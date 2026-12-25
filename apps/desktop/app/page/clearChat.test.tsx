// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Conversation, ConversationFolder, Message } from "@/types";
import { AGENT_SLASH_COMMANDS, SLASH_COMMANDS } from "@/app/components/marven/SlashMenu";
import { NOTICE_EVENT, type Notice } from "@/lib/notices";
import { useConversationActions } from "./useConversationActions";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const message = (id: string, extra: Partial<Message> = {}) =>
  ({ id, role: "user", content: id, createdAt: new Date(), ...extra }) as unknown as Message;

let root: Root;
let actions: ReturnType<typeof useConversationActions>;
let conversations: Conversation[];
let folders: ConversationFolder[];
let notices: Notice[];
const onNotice = (e: Event) => notices.push((e as CustomEvent<Notice>).detail);

function Harness({ start }: { start: Message[] }) {
  const [list, setList] = useState([{ id: "c", name: "c", mode: "chat", messages: start } as unknown as Conversation]);
  const [folderList, setFolderList] = useState<ConversationFolder[]>(["one", "two"].map((id) => ({ id, name: id, createdAt: "" })));
  conversations = list;
  folders = folderList;
  actions = useConversationActions({
    conversations: list, folders: folderList,
    setConversations: setList, activeConversationId: "c", setActiveConversationId: () => {},
    activeConversation: list[0], activeMode: "chat", isLoading: false, setFolders: setFolderList, setChatTokenUsage: () => {},
  });
  return null;
}
const ids = () => conversations[0].messages.map((m) => m.id);

beforeEach(() => {
  notices = [];
  window.addEventListener(NOTICE_EVENT, onNotice);
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  window.removeEventListener(NOTICE_EVENT, onNotice);
});

describe("clearing a chat", () => {
  it("can be undone, keeping anything said since", () => {
    act(() => root.render(createElement(Harness, { start: [message("a"), message("b", { isStreaming: true })] })));
    act(() => actions.handleClearChat());
    expect(ids()).toEqual([]);
    act(() => actions.addMessageToConversation("c", message("later")));
    act(() => { notices[0].action!.run(); });
    expect(ids()).toEqual(["a", "b", "later"]);
    expect(conversations[0].messages.some((m) => m.isStreaming)).toBe(false);
  });

  it("does nothing to an empty chat", () => {
    act(() => root.render(createElement(Harness, { start: [] })));
    act(() => actions.handleClearChat());
    expect(notices).toEqual([]);
  });

  it("isn't what \"/\" then Enter runs", () => {
    expect(SLASH_COMMANDS[0].command).not.toBe("/clear");
    expect(AGENT_SLASH_COMMANDS[0].command).not.toBe("/clear");
  });
});

it("deleting a folder can be undone, chats included", () => {
  act(() => root.render(createElement(Harness, { start: [message("a")] })));
  act(() => actions.handleMoveConversation("c", "one"));
  act(() => actions.handleDeleteFolder("one"));
  expect([folders.map((f) => f.id), conversations[0].folderId]).toEqual([["two"], null]);
  act(() => { notices[0].action!.run(); });
  expect([folders.map((f) => f.id), conversations[0].folderId]).toEqual([["one", "two"], "one"]);
});
