// @vitest-environment jsdom
import { act, createElement, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { BACKUP_RESTORE_EVENT, collectBackup } from "@/lib/backup";
import type { Conversation, ConversationFolder } from "@/types";
import { useBackupRestore } from "./useBackupRestore";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const folder = (id: string, extra = {}): ConversationFolder => ({ id, name: id, createdAt: "", ...extra });
const chat = (id: string, folderId: string) =>
  ({ id, name: id, mode: "chat", messages: [], createdAt: "2026-01-01", updatedAt: "2026-01-01", folderId }) as Conversation;

it("puts Mini Me's chats from a backup in the folder he already has here", async () => {
  let conversations: Conversation[] = [], folders: ConversationFolder[] = [];
  function Page() {
    const [list, setConversations] = useState([chat("here", "his-here")]);
    const [folderList, setFolders] = useState([folder("his-here", { origin: "mini-me" })]);
    [conversations, folders] = [list, folderList];
    const skip = () => {};
    useBackupRestore({
      conversations: list, folders: folderList, promptTemplates: [], customShortcuts: [], mcpServers: [], setConversations, setFolders,
      setMemories: skip, setPromptTemplates: skip, setCustomShortcuts: skip, setMcpServers: skip, setUserProfile: skip,
      agentMessagesByConvRef: useRef(new Map()), agentEditorByConvRef: useRef(new Map()), persistAgentTimerRef: useRef(null), persistAgentWriteRef: useRef(null),
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Page)));
  const backup = collectBackup(localStorage);
  backup.data.conversations = [chat("a", "his-there"), chat("b", "mine")];
  backup.data.folders = [folder("his-there", { origin: "mini-me" }), folder("mine")];
  await act(async () => void window.dispatchEvent(new CustomEvent(BACKUP_RESTORE_EVENT, { detail: { backup, onDone: () => {} } })));
  expect(folders.map((f) => f.id)).toEqual(["his-here", "mine"]);
  expect(Object.fromEntries(conversations.map((c) => [c.id, c.folderId]))).toEqual({ here: "his-here", a: "his-here", b: "mine" });
  act(() => root.unmount());
});
