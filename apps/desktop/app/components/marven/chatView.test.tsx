// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import packageJson from "@/package.json";
import { getRelease } from "@/lib/changelog";
import { OPEN_SETTINGS_EVENT } from "@/lib/settingsNav";
import { saveProfile } from "@/lib/userProfile";
import { CodeBlock } from "./CodeBlock";
import { InputBar } from "./InputBar";
import { Message } from "./Message";
import { StartScreen } from "./StartScreen";
import { WhatsNewCard } from "./WhatsNewCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
const button = (name: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name);

beforeEach(() => {
  localStorage.clear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); });

describe("a failed reply", () => {
  const show = (error: "key" | "other", onRetry = vi.fn()) => {
    act(() => root.render(createElement(Message, {
      message: { id: "1", role: "assistant", content: "Groq rejected the key.", timestamp: new Date(), error },
      onRetry, onRetryWith: vi.fn(), onChangeModel: vi.fn(),
    })));
    return onRetry;
  };

  it("offers a retry, another model and the key page", () => {
    const onRetry = show("key");
    const opened = vi.fn();
    window.addEventListener(OPEN_SETTINGS_EVENT, (e) => opened((e as CustomEvent).detail.page), { once: true });
    act(() => button("Try again")!.click());
    act(() => button("Check the API key")!.click());
    expect(onRetry).toHaveBeenCalledOnce();
    expect(opened).toHaveBeenCalledWith("keys-ai");
    expect(button("Change model")).toBeTruthy();
  });

  it("doesn't mention a key when that isn't the problem", () => {
    show("other");
    expect(button("Check the API key")).toBeUndefined();
  });
});

describe("your own message", () => {
  const show = (props: object = {}) => {
    const onEdit = vi.fn();
    act(() => root.render(createElement(Message, {
      message: { id: "1", role: "user", content: "Plan a trip", timestamp: new Date() }, onEdit, onBranch: vi.fn(), ...props,
    })));
    return onEdit;
  };
  const type = (text: string) => act(() => {
    const box = host.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, text);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });

  it("is sent again, changed or not", () => {
    const onEdit = show();
    act(() => button("Edit message")!.click());
    act(() => button("Save & Resend")!.click());
    expect(host.querySelector("textarea")).toBeNull();
    expect(onEdit).toHaveBeenLastCalledWith("Plan a trip");
    act(() => button("Edit message")!.click());
    type("Plan a longer trip");
    act(() => button("Save & Resend")!.click());
    expect(onEdit).toHaveBeenLastCalledWith("Plan a longer trip");
  });

  it("can be copied, but not changed, while a reply is coming", () => {
    show({ disabled: true });
    expect(button("Copy")!.disabled).toBe(false);
    expect(button("Edit message")!.disabled).toBe(true);
    act(() => button("More actions")!.click());
    expect(button("Continue in a new chat")!.disabled).toBe(true);
  });
});

describe("the message box", () => {
  const show = (props: object) => act(() => root.render(createElement(InputBar, {
    value: "", isLoading: false, isVoiceSupported: true, voiceState: "idle", provider: "groq", selectedModel: "m", speechEnabled: true, wakeEnabled: false,
    sttProvider: "local", tokenUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 }, voiceError: null, lastHeard: "",
    onChange: vi.fn(), onSend: vi.fn(), onStop: vi.fn(), onVoiceClick: vi.fn(), onModelSelect: vi.fn(), onToggleSpeech: vi.fn(), onToggleWakeWord: vi.fn(), ...props,
  } as never)));

  it("turns Send into Stop while replying, and still takes the next message", () => {
    const onSend = vi.fn(), onStop = vi.fn();
    show({ isLoading: true, onSend, onStop });
    expect(button("Send message")).toBeUndefined();
    act(() => button("Stop generating")!.click());
    expect(onStop).toHaveBeenCalledOnce();
    show({ isLoading: true, value: "and then?", onSend, onStop });
    expect(button("Stop generating")).toBeTruthy();
    act(() => button("Send after this reply")!.click());
    expect(onSend).toHaveBeenCalledOnce();
  });

  it("says what is on, and where speech is handled", () => {
    show({});
    expect(button("Read replies aloud")!.getAttribute("aria-pressed")).toBe("true");
    expect(button("Listen for “Hey Marven”")!.getAttribute("aria-pressed")).toBe("false");
    expect(button("Start voice input")!.title).toContain("runs on this machine");
  });

  it("adds files from its + menu", () => {
    show({});
    const picked = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    act(() => button("Add a picture or document")!.click());
    expect(document.activeElement?.textContent).toBe("Add image");
    act(() => button("Add document (PDF, DOCX)")!.click());
    expect((picked.mock.contexts[0] as HTMLInputElement).accept).toContain(".docx");
    expect(host.querySelector('[role="menu"]')).toBeNull();
  });
});

it("an empty chat offers the last one only when there is one", () => {
  const onOpenChat = vi.fn();
  const show = (lastChat?: { id: string; name: string }) => act(() => root.render(createElement(StartScreen, {
    userName: "Sam", lastChat, onOpenChat, onExplainFile: vi.fn(), onOpenProject: vi.fn(), onPlan: vi.fn(),
  })));
  show();
  expect(host.querySelector("h2")!.textContent).toMatch(/^Good \w+, Sam$/);
  expect(host.querySelectorAll("button")).toHaveLength(3);
  show({ id: "c1", name: "Trip" });
  act(() => host.querySelector("button")!.click());
  expect(onOpenChat).toHaveBeenCalledWith("c1");
});

describe("a code block", () => {
  it("names its language, colours it and copies it exactly", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const code = "const a = 1;\n\nreturn a;";
    await act(async () => root.render(createElement(CodeBlock, null, createElement("code", { className: "language-js" }, `${code}\n`))));
    await vi.waitFor(() => expect(host.querySelector(".tok-keyword")).toBeTruthy());
    expect(host.querySelector("pre")!.textContent).toBe(code);
    await act(async () => button("Copy code")!.click());
    expect(writeText).toHaveBeenCalledWith(code);
    vi.unstubAllGlobals();
  });
});

describe("What's New", () => {
  const show = () => act(() => root.render(createElement(WhatsNewCard)));
  it.runIf(getRelease(packageJson.version))("isn't for someone who has just installed Marven", () => {
    show();
    expect(host.textContent).toBe("");
    act(() => root.render(null));
    saveProfile({ name: "Sam" });
    localStorage.removeItem("marven_last_seen_version");
    show();
    expect(host.textContent).toContain(packageJson.version);
  });
});
