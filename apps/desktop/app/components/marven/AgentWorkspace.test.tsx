// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setAgentLayout } from "@/lib/agentLayout";

const stub = vi.hoisted(() => (name: string) => ({ [name]: () => <div data-part={name} /> }));
vi.mock("./AgentPanel", () => stub("AgentPanel"));
vi.mock("./EditorPanel", () => stub("EditorPanel"));
vi.mock("./FileExplorer", () => stub("FileExplorer"));
import { AgentWorkspace } from "./AgentWorkspace";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let box: HTMLDivElement;
let root: Root;
const noop = () => {};
function show(props: Record<string, unknown> = {}) {
  act(() => root.render(createElement(AgentWorkspace, {
    sidebarOpen: true, messages: [], input: "", isRunning: false, error: null, provider: "groq", model: "m",
    tokenUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 }, workspaceRoot: "/shop", files: [], recentWorkspaces: [],
    selectedFilePath: null, fileContent: "", openTabs: [], activeTabIndex: -1, fileBuffers: new Map(), checkpoints: [], shortcuts: [],
    promptTemplates: [], mcpServers: [], onSelectFile: noop, onOpenFolder: noop, ...props,
  } as never)));
}
const button = (label: string) => box.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const click = (label: string) => act(() => button(label).click());
/** The parts on screen, in order. */
const parts = () => [...box.querySelectorAll<HTMLElement>("[data-part]")].map((el) => el.dataset.part);

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); vi.unstubAllGlobals(); });

it("has icons with names for Editor, Changes and Terminal", () => {
  show();
  for (const name of ["Editor", "Changes", "Terminal"]) {
    expect(button(name).textContent).toBe("");
    expect(button(name).title).toContain(name);
  }
});

it("Hybrid: the editor comes first, with the chat beside it", () => {
  show();
  click("Editor");
  expect(parts()).toEqual(["FileExplorer", "EditorPanel", "AgentPanel"]);
  expect(button("Editor").getAttribute("aria-pressed")).toBe("true");
});

it("Chat first: the chat comes first and stays when the panel opens and closes", () => {
  act(() => setAgentLayout("chat-first"));
  show();
  expect(parts()).toEqual(["AgentPanel"]);
  const chat = box.querySelector('[data-part="AgentPanel"]');
  click("Editor");
  expect(parts()).toEqual(["AgentPanel", "FileExplorer", "EditorPanel"]);
  click("Changes");
  expect(parts()).toEqual(["AgentPanel", "EditorPanel"]);
  click("Changes");
  expect(parts()).toEqual(["AgentPanel"]);
  click("Terminal");
  expect(button("Terminal").getAttribute("aria-pressed")).toBe("true");
  click("Terminal");
  expect(parts()).toEqual(["AgentPanel"]);
  click("Show side panel");
  click("Hide side panel");
  expect(box.querySelector('[data-part="AgentPanel"]')).toBe(chat);
});

it("Chat first: a file the agent opens doesn't open the panel, one you open does", () => {
  act(() => setAgentLayout("chat-first"));
  show({ isRunning: true });
  show({ isRunning: true, selectedFilePath: "a.js" });
  expect(parts()).toEqual(["AgentPanel"]);
  show({ isRunning: false, selectedFilePath: "b.js" });
  expect(parts()).toContain("EditorPanel");
});

it("switches while it's open", () => {
  show();
  click("Editor");
  act(() => setAgentLayout("chat-first"));
  expect(parts()[0]).toBe("AgentPanel");
  act(() => setAgentLayout("hybrid"));
  expect(parts().at(-1)).toBe("AgentPanel");
});
