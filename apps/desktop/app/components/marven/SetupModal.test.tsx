// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LocalServer } from "@/lib/localServers";
import { SetupModal } from "./SetupModal";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const server = (id: LocalServer["id"], running: boolean, models: string[] = []): LocalServer => ({ id, running, models, address: `localhost:${id}`, onThisComputer: true });
const nothing = () => [server("ollama", false), server("lmstudio", false), server("llamaserver", false)];

let box: HTMLDivElement;
let root: Root;
let servers: LocalServer[];
let keyResult: string;
let saved: Record<string, unknown>;
const onSave = vi.fn();

beforeEach(async () => {
  onSave.mockClear();
  servers = nothing();
  keyResult = "works";
  saved = { enabledProviders: { groq: true, openai: false } };
  (window as unknown as { marvenElectron?: unknown }).marvenElectron = {
    getSettings: async () => ({ ...saved, groqApiKeyConfigured: !!saved.groqApiKey }),
    saveSettings: async (patch: Record<string, unknown>) => { saved = { ...saved, ...patch }; },
  };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url === "/api/backends" ? { servers } : { result: keyResult })));
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
  await act(async () => root.render(createElement(SetupModal, { onSave })));
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  delete (window as unknown as { marvenElectron?: unknown }).marvenElectron;
  vi.unstubAllGlobals();
});

const press = (text: string) => act(async () => [...box.querySelectorAll("button")].find((b) => b.textContent === text)!.click());
const type = (selector: string, value: string) => act(async () => {
  const input = box.querySelector<HTMLInputElement>(selector)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
async function toBackends() { await type("input", "Sam"); await press("Continue"); }
async function toModel() { await toBackends(); await press("Next"); await press("Next"); await press("Next"); }

it("starts with LM Studio when that's what's running, and shows it in the model menu", async () => {
  servers = [server("ollama", false), server("lmstudio", true, ["qwen"]), server("llamaserver", false)];
  await toModel();
  expect(box.textContent).toContain("LM Studio is ready");
  expect(box.textContent).toContain("Marven will start with LM Studio · qwen. It answers on this computer.");
  await press("Got it — let me in");
  expect(onSave).toHaveBeenCalledWith("Sam", { provider: "lmstudio", model: "qwen" });
  expect(saved.enabledProviders).toEqual({ groq: true, openai: false, lmstudio: true });
});

it("looks again when an app is started, and says when it has no model", async () => {
  await toBackends();
  expect(box.textContent).toContain("None found");
  servers = [server("ollama", false), server("lmstudio", true), server("llamaserver", false)];
  await press("Check again");
  expect(box.textContent).toContain("Running, no model");
  servers[1].models = ["qwen"];
  await press("Check again");
  expect(box.textContent).not.toContain("Check again");
});

it("saves a key that works, starts with it, and says where messages go", async () => {
  servers = [server("ollama", true, ["llama3"]), ...nothing().slice(1)];
  await toModel();
  await type("input[type=password]", " gsk_1 ");
  await press("Add key");
  expect(saved.groqApiKey).toBe("gsk_1");
  expect(box.textContent).toContain("Groq key saved on this computer.");
  expect(box.textContent).toContain("Marven will start with Groq. What you ask is sent to Groq.");
  expect(box.querySelector<HTMLInputElement>("input[type=password]")!.value).toBe("");
  await press("Got it — let me in");
  expect(onSave).toHaveBeenCalledWith("Sam", { provider: "groq" });
});

it("doesn't save a refused key, but saves one that couldn't be checked", async () => {
  await toModel();
  expect(box.textContent).toContain("Nothing is set up yet");
  keyResult = "wrong";
  await type("input[type=password]", "bad");
  await press("Add key");
  expect(box.textContent).toContain("Groq didn't accept this key");
  expect(saved).not.toHaveProperty("groqApiKey");
  keyResult = "unknown";
  await press("Add key");
  expect(saved.groqApiKey).toBe("bad");
  expect(box.textContent).toContain("couldn't check it with Groq");
});

it("can be skipped with nothing set up", async () => {
  await toBackends();
  await press("Skip & explore");
  expect(onSave).toHaveBeenCalledWith("Sam", null);
});

it("asks how the agent's page should look, with Hybrid chosen until you pick", async () => {
  localStorage.removeItem("marven-agent-layout");
  await toBackends();
  await press("Next");
  await press("Next");
  const chosen = () => box.querySelector('[role="radio"][aria-checked="true"]')!.textContent;
  expect(chosen()).toContain("Hybrid");
  await act(async () => [...box.querySelectorAll<HTMLElement>('[role="radio"]')].find((b) => b.textContent!.startsWith("Chat first"))!.click());
  expect(chosen()).toContain("Chat first");
  expect(localStorage.getItem("marven-agent-layout")).toBe("chat-first");
  localStorage.removeItem("marven-agent-layout");
});
