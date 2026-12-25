// @vitest-environment jsdom
import { StrictMode, act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useModelSelection } from "./useModelSelection";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

it("never writes the defaults over the saved model while starting", () => {
  localStorage.setItem("marven_chat_provider", '"lmstudio"');
  localStorage.setItem("marven_chat_model_by_provider", '{"lmstudio":"my-model"}');
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  const writes = vi.spyOn(Storage.prototype, "setItem");
  function Harness() {
    const { provider, selectedModel } = useModelSelection("chat");
    return createElement("p", null, `${provider} ${selectedModel}`);
  }
  const box = document.createElement("div");
  root = createRoot(box);
  act(() => root.render(createElement(StrictMode, null, createElement(Harness))));
  expect(box.textContent).toBe("lmstudio my-model");
  const chat = writes.mock.calls.filter(([key]) => key === "marven_chat_provider" || key === "marven_chat_model_by_provider");
  expect(chat.length).toBeGreaterThan(0);
  for (const [, value] of chat) expect(value).toMatch(/lmstudio"$|my-model/);
});
