// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { OPEN_SETTINGS_EVENT, type SettingsRequestPage } from "@/lib/settingsNav";
import { getSystemPrompt, setSystemPrompt } from "@/lib/systemPrompt";
import { SettingsModal } from "./SettingsModal";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MASK = "••••••••";
let box: HTMLDivElement;
let root: Root;
let isOpen: boolean;
const saveSettings = vi.fn(async (_patch: Record<string, unknown>) => ({}));
const noop = () => {};

const render = () => act(async () => root.render(isOpen ? createElement(SettingsModal, {
  shortcuts: [], onSave: noop, onClose: () => { isOpen = false; }, promptTemplates: [], mcpServers: [], onSaveTemplates: noop, onSaveMCPServers: noop,
}) : null));

beforeEach(async () => {
  window.matchMedia ??= (() => ({ matches: false, addEventListener: noop, removeEventListener: noop })) as never;
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, json: async () => ({}) })));
  saveSettings.mockClear();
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
  expect(saveSettings).toHaveBeenLastCalledWith({ customWakeWord: "computer" });
});
