// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { OPEN_SETTINGS_EVENT, type SettingsRequestPage } from "@/lib/settingsNav";
import { getSystemPrompt, setSystemPrompt } from "@/lib/systemPrompt";
import { useLibrarySettings } from "@/app/page/useLibrarySettings";
import { __forgetKeptForTests } from "@/hooks/useKept";
import { NOTICE_EVENT, type Notice } from "@/lib/notices";
import { SettingsModal } from "./SettingsModal";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MASK = "••••••••";
let box: HTMLDivElement;
let root: Root;
let isOpen: boolean;
const saveSettings = vi.fn(async (_patch: Record<string, unknown>) => ({}));
const noop = () => {};

let library: ReturnType<typeof useLibrarySettings>;
let workspaceRoot: string | null = null;
let notices: Notice[] = [];
const onNotice = (e: Event) => notices.push((e as CustomEvent<Notice>).detail);

// The lists belong to the page and outlive Settings, as in the app.
function Page({ open }: { open: boolean }) {
  library = useLibrarySettings();
  return open ? createElement(SettingsModal, {
    shortcuts: library.customShortcuts, onSave: library.handleSaveShortcuts, onClose: () => { isOpen = false; },
    promptTemplates: library.promptTemplates, mcpServers: library.mcpServers,
    onSaveTemplates: library.handleSavePromptTemplates, onSaveMCPServers: library.handleSaveMCPServers, workspaceRoot,
  }) : null;
}
const render = () => act(async () => root.render(createElement(Page, { open: isOpen })));

beforeEach(async () => {
  window.matchMedia ??= (() => ({ matches: false, addEventListener: noop, removeEventListener: noop })) as never;
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, json: async () => ({}) })));
  saveSettings.mockClear();
  localStorage.clear();
  __forgetKeptForTests();
  workspaceRoot = null;
  notices = [];
  window.addEventListener(NOTICE_EVENT, onNotice);
  setSystemPrompt("");
  const known = {
    getSettings: async () => ({ groqApiKey: MASK, voiceTtsProvider: "elevenlabs" }), getVersion: async () => "1.0.0", saveSettings,
  };
  (window as never as { marvenElectron: unknown }).marvenElectron = new Proxy(known, {
    get: (target, name: string) => target[name as keyof typeof known] ?? (name.startsWith("on") ? () => noop : undefined),
  });
  isOpen = true;
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
  await render();
});
afterEach(async () => {
  await act(async () => root.unmount());
  window.removeEventListener(NOTICE_EVENT, onNotice);
  box.remove();
  delete (window as never as { marvenElectron?: unknown }).marvenElectron;
  vi.unstubAllGlobals();
});

const go = (page: SettingsRequestPage) => act(async () => void window.dispatchEvent(new CustomEvent(OPEN_SETTINGS_EVENT, { detail: { page } })));
const field = (selector: string) => box.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
async function type(selector: string, value: string) {
  const el = field(selector);
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    el.focus();
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const leave = () => act(async () => (document.activeElement as HTMLElement).blur());
async function escape() {
  await act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  await render();
}
const button = (text: string) => [...box.querySelectorAll("button")].find((b) => b.textContent === text)!;

it("saves only the key that was typed when its field is left, and says so", async () => {
  await go("keys-ai");
  await type("#key-openai", " sk-new ");
  await leave();
  expect(saveSettings.mock.calls).toEqual([[{ openaiApiKey: "sk-new" }]]);
  expect(box.querySelector('[role="status"]')?.textContent).toBe("Saved");
});

it("saves a typed key when Settings is closed with Escape", async () => {
  await go("keys-ai");
  await type("#key-anthropic", "sk-ant");
  await escape();
  expect(box.textContent).toBe("");
  expect(saveSettings).toHaveBeenCalledWith({ anthropicApiKey: "sk-ant" });
});

it("saves typed text when Settings goes away without its fields being left", async () => {
  await type("textarea", "Answer briefly");
  await go("keys-voice");
  await type("#key-elevenlabs", "el-key");
  isOpen = false;
  await render();
  expect(getSystemPrompt()).toBe("Answer briefly");
  expect(saveSettings).toHaveBeenCalledWith({ elevenLabsApiKey: "el-key" });
});

it("never replaces a stored key with its dots", async () => {
  await go("keys-ai");
  await type("#key-groq", MASK.slice(1));
  await leave();
  await act(async () => button("Save credentials").click());
  expect(saveSettings).not.toHaveBeenCalled();
  await type("#key-groq", `${MASK}gsk_new`);
  await leave();
  expect(saveSettings).toHaveBeenCalledWith({ groqApiKey: "gsk_new" });
});

it("removes an emptied key only with the Save button", async () => {
  await go("keys-ai");
  await type("#key-groq", "");
  await leave();
  expect(saveSettings).not.toHaveBeenCalled();
  await act(async () => button("Save credentials").click());
  expect(saveSettings.mock.calls).toEqual([[{ groqApiKey: "" }]]);
});

it("saves the ElevenLabs voice and the wake word when their fields are left", async () => {
  await go("voice");
  await type('input[placeholder="JBFqnCBsd6RMkjVDRZzb"]', "my-voice");
  await leave();
  expect(saveSettings).toHaveBeenLastCalledWith({ elevenLabsVoiceId: "my-voice" });
  expect(button("Save voice")).toBeUndefined();
  await type('input[class*="w-36"]', "computer");
  await leave();
  expect(saveSettings).toHaveBeenLastCalledWith({ customWakeWords: ["computer"] });
  expect(field('input[class*="w-36"]').value).toBe("");
});

it("keeps several wake words, and takes one away", async () => {
  await go("voice");
  await type('input[class*="w-36"]', "computer");
  await press("Add");
  await type('input[class*="w-36"]', "Jarvis, Computer");
  await press("Add");
  expect(saveSettings).toHaveBeenLastCalledWith({ customWakeWords: ["computer", "Jarvis"] });
  await press('Remove "computer"');
  expect(saveSettings).toHaveBeenLastCalledWith({ customWakeWords: ["Jarvis"] });
  expect(named('Remove "computer"')).toBeUndefined();
  saveSettings.mockClear();
  await type('input[class*="w-36"]', "!");
  await press("Add");
  expect(saveSettings).not.toHaveBeenCalled();
});

const named = (name: string) => [...box.querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name)!;
const press = (name: string) => act(async () => named(name).click());
async function reopen() {
  isOpen = true;
  await render();
}

it.each([
  ["templates", "Add template", "textarea", "Review this"],
  ["shortcuts", "Add shortcut", 'input[placeholder*="abel"]', "Mail"],
  ["connectors", "Add server", "input:not([type=search])", "files"],
] as const)("keeps a half-filled form on the %s page when Settings closes, until it is cancelled", async (page, add, selector, text) => {
  await go(page);
  const opener = [...box.querySelectorAll("button")].find((b) => b.textContent!.trim() === add) ?? [...box.querySelectorAll("button")].find((b) => /add/i.test(b.textContent!))!;
  await act(async () => opener.click());
  await type(selector, text);
  await escape();
  expect(box.querySelector("[role=dialog]")).toBeNull();
  await reopen();
  await go(page);
  expect(field(selector).value).toBe(text);
  await press("Cancel");
  await go("about");
  await go(page);
  expect(field(selector)).toBeNull();
});

it("a deleted template, shortcut or connector comes back in its place, also after Settings closed", async () => {
  const template = (id: string) => ({ id, trigger: id, prompt: id });
  await act(async () => {
    library.handleSavePromptTemplates([template("a"), template("b"), template("c")]);
    library.handleSaveShortcuts([{ trigger: "x", url: "https://x.test" }, { trigger: "y", url: "https://y.test" }]);
    library.handleSaveMCPServers([{ id: "m", name: "Files", command: "files", enabled: true, trusted: true }]);
  });
  await go("templates");
  await press("Delete /b");
  await go("shortcuts");
  await act(async () => box.querySelector<HTMLElement>('[aria-label="Delete shortcut"]')!.click());
  await go("connectors");
  await press("Remove Files");
  expect([library.promptTemplates.length, library.customShortcuts.length, library.mcpServers.length]).toEqual([2, 1, 0]);
  await escape();
  await act(async () => library.handleSavePromptTemplates((latest) => [...latest, template("d")]));
  for (const notice of notices) await act(async () => notice.action!.run());
  expect(library.promptTemplates.map((t) => t.id)).toEqual(["a", "b", "c", "d"]);
  expect(library.customShortcuts.map((s) => s.trigger)).toEqual(["x", "y"]);
  expect(library.mcpServers.map((s) => s.id)).toEqual(["m"]);
  expect(JSON.parse(localStorage.getItem("marven_prompt_templates")!)).toHaveLength(4);
});

it("Reindex now needs an open folder, and says why indexing failed", async () => {
  await go("editor");
  expect(named("Reindex now").disabled).toBe(true);
  expect(box.textContent).toContain("Open a folder in Agents first");

  let ran = false;
  let modelMissing = false;
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    calls.push(url.split("?")[0]);
    if (url === "/api/index/run-full") ran = true;
    return { ok: true, status: 200, json: async () => ({ running: false, stats: null, lastError: ran ? "Cannot reach Ollama" : null, modelMissing }) };
  }));
  workspaceRoot = "/work/shop";
  await render();
  expect(named("Reindex now").disabled).toBe(false);
  expect(box.textContent).toContain("Folder: shop");
  await press("Reindex now");
  expect(calls).toContain("/api/index/run-full");
  expect(box.querySelector("[role=alert]")!.textContent).toContain("Cannot reach Ollama");

  // Opening a folder doesn't download the model by itself, so say which button does.
  modelMissing = true;
  await press("Reindex now");
  expect(box.textContent).toContain("Choose Reindex now to download it");
  expect(box.querySelector("[role=alert]")).toBeNull();
});

it("asks before clearing the browser's history and sign-ins", async () => {
  const clearBrowsingData = vi.fn(async () => true);
  Object.assign((window as never as { marvenElectron: object }).marvenElectron, { browser: { clearBrowsingData } });
  await act(async () => root.render(null));
  await render();
  await go("data");
  await act(async () => button("Clear browsing data").click());
  expect(clearBrowsingData).not.toHaveBeenCalled();
  await act(async () => button("Cancel").click());
  await act(async () => button("Clear browsing data").click());
  await act(async () => button("Clear them").click());
  expect(clearBrowsingData).toHaveBeenCalledTimes(1);
  expect(button("Cleared")).toBeDefined();
});

it.each([
  ["Win32", "Ctrl+Enter to save"],
  ["Linux x86_64", "Ctrl+Enter to save"],
  ["MacIntel", "⌘↵ to save"],
])("shows the save shortcut for the computer it runs on (%s)", async (platform, hint) => {
  const spy = vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
  await go("general");
  await render();
  expect(box.textContent).toContain(hint);
  spy.mockRestore();
});
