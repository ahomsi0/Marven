// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ToolCallState } from "@/types";
import { useAgentAsk } from "./useAgentAsk";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const call = (callId: string, command: string): ToolCallState => ({ callId, tool: "run_command", args: { command }, status: "awaiting_approval" });
const approve = vi.fn(async (_id: string, _accept: boolean) => {});
let root: Root;
let asked: ReturnType<typeof useAgentAsk>;
let misheardByMiniMe: (said: { id: string; text: string }) => void;
let fromMiniMe: (said: { id: string; accept: boolean }) => void;
function App({ waiting }: { waiting?: ToolCallState }) {
  asked = useAgentAsk(waiting, approve);
  return null;
}
const show = (waiting?: ToolCallState) => act(() => root.render(<App waiting={waiting} />));

beforeEach(() => {
  vi.useFakeTimers();
  approve.mockClear();
  (window as unknown as { marvenElectron: unknown }).marvenElectron = { onCompanionAnswerAgent: (cb: typeof fromMiniMe) => { fromMiniMe = cb; return () => {}; }, onCompanionMisheard: (cb: typeof misheardByMiniMe) => { misheardByMiniMe = cb; return () => {}; } };
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  delete (window as unknown as { marvenElectron?: unknown }).marvenElectron;
  vi.useRealTimers();
});

it("takes a spoken yes only for the call that is shown, and not one said before it was", () => {
  show(call("a", "npm test"));
  const saidForA = Date.now() + 500;
  vi.advanceTimersByTime(1000);
  // The next question is up before the words have been worked out: the yes was for the one before.
  show(call("b", "git push"));
  vi.advanceTimersByTime(3000);
  asked.answer("a", true, saidForA);
  asked.answer("b", true, saidForA);
  expect(approve).not.toHaveBeenCalled();
  fromMiniMe({ id: "b", accept: true });
  expect(approve.mock.calls).toEqual([["b", true]]);
});

it("takes a press and a no at once, but never a yes to what isn't shown whole", () => {
  show(call("a", "npm test"));
  asked.answer("a", true);
  show(call("b", "npm test\nrm -rf build"));
  vi.advanceTimersByTime(2000);
  asked.answer("b", true, Date.now());
  asked.answer("b", true);
  asked.answer("b", false, 0);
  show();
  asked.answer("b", true);
  expect(approve.mock.calls).toEqual([["a", true], ["b", false]]);
});

it("shows what was heard when it is no answer, for that question only", () => {
  show(call("a", "npm test"));
  act(() => { asked.heardWrong("A groom."); });
  act(() => { asked.heardWrong("What are we having for dinner tonight?"); });
  expect(asked.misheard).toBe("A groom");
  act(() => { vi.advanceTimersByTime(11_000); });
  expect(asked.misheard).toBe("");
  act(() => { for (const noise of ["[BLANK_AUDIO]", "(music)", "...", ""]) asked.heardWrong(noise); });
  expect(asked.misheard).toBe("");
  act(() => { misheardByMiniMe({ id: "old", text: "a proof" }); });
  expect(asked.misheard).toBe("");
  act(() => { misheardByMiniMe({ id: "a", text: "a proof" }); });
  expect(asked.misheard).toBe("a proof");
  show(call("b", "git push"));
  expect(asked.misheard).toBe("");
  expect(approve).not.toHaveBeenCalled();
});

it("takes no words said before the question was up", () => {
  show();
  expect(asked.asked(Date.now())).toBeNull();
  show(call("a", "npm test"));
  const now = Date.now();
  expect(asked.asked(now - 1)).toBeNull();
  expect(asked.asked(now)!.id).toBe("a");
});
