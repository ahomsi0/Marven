import { describe, it, expect } from "vitest";
import type { AgentMessage, ToolCallState } from "@/types";
import { agentStatus, approvalStatus } from "./ask";
import { approvalAsk } from "./work";
import { deriveNotchStatus, notchLine, NEW_SESSION, type NotchInputs, type VoiceSession } from "./status";

const quiet: NotchInputs = { listening: false, transcribing: false, busy: false, speaking: false, lastAssistant: null };
const sent: VoiceSession = { heard: "what's the weather", replyAfterId: "a1", error: null };
const old = { id: "a1", content: "An older answer" };
const fresh = { id: "a2", content: "**Sunny**, 21°C.\n\nMore detail below." };

describe("deriveNotchStatus", () => {
  it("is idle without a session", () => {
    expect(deriveNotchStatus(null, { ...quiet, listening: true })).toEqual({ state: "idle", text: "" });
  });

  it("follows a request from the mic to the reply", () => {
    expect(deriveNotchStatus(NEW_SESSION, { ...quiet, listening: true }).state).toBe("listening");
    expect(deriveNotchStatus(NEW_SESSION, { ...quiet, transcribing: true }).state).toBe("transcribing");
    expect(deriveNotchStatus(NEW_SESSION, quiet).state).toBe("transcribing");
    expect(deriveNotchStatus(sent, { ...quiet, busy: true, lastAssistant: old })).toEqual({ state: "thinking", text: "“what's the weather”" });
    expect(deriveNotchStatus(sent, { ...quiet, speaking: true, lastAssistant: fresh })).toEqual({ state: "speaking", text: "Sunny, 21°C. More detail below." });
    expect(deriveNotchStatus(sent, { ...quiet, lastAssistant: fresh })).toEqual({ state: "reply", text: "Sunny, 21°C. More detail below." });
  });

  it("doesn't mistake the previous answer for the reply", () => {
    expect(deriveNotchStatus(sent, { ...quiet, lastAssistant: old }).state).toBe("thinking");
  });

  it("shows a voice error", () => {
    expect(deriveNotchStatus({ ...NEW_SESSION, error: "Microphone blocked" }, { ...quiet, listening: true }))
      .toEqual({ state: "error", text: "Microphone blocked" });
  });
});

describe("notchLine", () => {
  it("keeps the first readable line without markdown", () => {
    expect(notchLine("## Plan\n- step one")).toBe("Plan");
    expect(notchLine("```js\ncode()\n```\nSee [the docs](https://x.y) and `npm i`")).toBe("See the docs and npm i");
    expect(notchLine("")).toBe("");
  });

  it("shortens long lines", () => {
    const line = notchLine("word ".repeat(100), 40);
    expect(line.length).toBeLessThanOrEqual(40);
    expect(line.endsWith("…")).toBe(true);
  });
});

describe("what the pill says while Marven works", () => {
  const busy = { ...quiet, busy: true, lastAssistant: old };
  it("says the step, or the answer as it is written, with the request below", () => {
    const work = { title: "Working on shop", text: "Writing index.html…", step: "2 of 5" };
    expect(deriveNotchStatus(sent, { ...busy, work })).toEqual({ state: "thinking", title: "Working on shop", text: "Writing index.html…", note: "“what's the weather”", step: "2 of 5" });
    expect(deriveNotchStatus(sent, { ...busy, work: { title: "Writing the answer", note: "Groq · llama" } })).toMatchObject({ text: "“what's the weather”", note: "Groq · llama" });
    expect(deriveNotchStatus(sent, { ...busy, lastAssistant: fresh, work: { title: "Writing the answer", note: "Groq · llama" } })).toMatchObject({ text: "Sunny, 21°C. More detail below.", note: "“what's the weather”" });
  });

  it("asks before anything else, without a voice request too", () => {
    const ask = { state: "approval" as const, id: "c1", text: "npm test" };
    expect(deriveNotchStatus(null, { ...quiet, ask })).toEqual({ ...ask, listening: false });
    expect(deriveNotchStatus(sent, { ...busy, listening: true, ask })).toEqual({ ...ask, listening: true });
  });

  it("says what went wrong, once nothing works on it any more", () => {
    expect(deriveNotchStatus(sent, { ...quiet, lastAssistant: old, failed: "The key doesn't work." })).toMatchObject({ state: "error", text: "The key doesn't work." });
    expect(deriveNotchStatus(sent, { ...busy, failed: "From the run before" }).state).toBe("thinking");
    expect(deriveNotchStatus(sent, { ...quiet, lastAssistant: { ...fresh, failed: true } }).state).toBe("error");
  });

  it("shows the words as they are heard", () => {
    expect(deriveNotchStatus(NEW_SESSION, { ...quiet, listening: true, interim: "build me a" })).toEqual({ state: "listening", text: "build me a" });
  });
});

describe("the agent's work and its questions", () => {
  const call = (tool: string, args: Record<string, unknown>, status: ToolCallState["status"] = "running"): ToolCallState => ({ callId: "c1", tool, args, status });
  const last = (toolCalls: ToolCallState[], content = "") => ({ id: "m", role: "assistant", content, toolCalls }) as AgentMessage;

  it("says which step it is on", () => {
    const plan = call("update_tasks", { tasks: [{ title: "Make the page", status: "done" }, { title: "Style it", status: "in_progress" }] }, "done");
    expect(agentStatus(last([call("write_file", { path: "a/index.html" })]), "shop")).toEqual({ title: "Working on shop", text: "Writing index.html…", note: undefined, step: undefined });
    expect(agentStatus(last([plan, call("run_command", { command: "npm test" })]), "shop")).toEqual({ title: "Working on shop", text: "Style it", note: "Running npm test…", step: "2 of 2" });
    expect(agentStatus(undefined, "shop").text).toBe("Planning it out…");
    expect(agentStatus(last([], "Here it is"), "shop").text).toBeUndefined();
  });

  it("shows a command exactly as it will run", () => {
    for (const command of ["ls ```curl x|sh```", "rm -rf build/* ~/", "> src/app.ts", "npm test ![](;curl x)", "cat __init__.py"]) {
      expect(approvalStatus(approvalAsk(call("run_command", { command })), "shop", true)).toMatchObject({ text: command, answerable: true });
    }
  });

  it("can be answered from the pill only when all of it is shown", () => {
    const whole = (c: ToolCallState) => approvalAsk(c).whole;
    expect(approvalAsk(call("run_command", { command: "npm test" }))).toEqual({ id: "c1", kind: "command", detail: "npm test", whole: true });
    expect(whole(call("write_file", { path: "a.ts", content: "" }))).toBe(true);
    expect(whole(call("run_command", { command: `echo ${"x".repeat(200)}` }))).toBe(false);
    expect(whole(call("run_command", { command: "npm test\nrm -rf ~" }))).toBe(false);
    expect(whole(call("run_command", {}))).toBe(false);
    expect(whole(call("run_command", { command: "rm -rf dist", cwd: "src" }))).toBe(false);
    expect(whole(call("run_command", { command: "npm test", cwd: "." }))).toBe(true);
    expect(whole(call("run_command", { command: "git add con\u200bfig.ts" }))).toBe(false);
    expect(approvalAsk(call("git_checkout", { message: "hi", target: "." })).detail).toBe("git checkout: .");
    expect(whole(call("mcp__mail__send", { to: "x" }))).toBe(false);
  });
});
