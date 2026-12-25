// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import type { AgentTask } from "@/lib/agent/taskList";
import { AgentTaskList } from "./AgentTaskList";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("says each task's state in words, folds itself when all are done, and keeps the user's choice", () => {
  const box = document.createElement("div");
  const root = createRoot(box);
  const show = (tasks: AgentTask[], running: boolean) => act(() => root.render(createElement(AgentTaskList, { tasks, running })));
  const states = () => [...box.querySelectorAll("li [role=img]")].map((el) => el.getAttribute("aria-label"));
  const tasks: AgentTask[] = [{ title: "One", status: "done" }, { title: "Two", status: "in_progress" }, { title: "Three", status: "pending" }];

  show(tasks, true);
  expect(states()).toEqual(["Done", "In progress", "To do"]);
  expect(box.textContent).toContain("1 of 3 done");
  show(tasks, false);
  expect(states()).toEqual(["Done", "Not finished", "To do"]);

  const finished = tasks.map((t) => ({ ...t, status: "done" as const }));
  show(finished, false);
  expect(box.querySelector("ol")).toBeNull();
  expect(box.querySelector("button")!.getAttribute("aria-expanded")).toBe("false");
  act(() => box.querySelector("button")!.click());
  expect(states()).toEqual(["Done", "Done", "Done"]);
  act(() => root.unmount());
});
