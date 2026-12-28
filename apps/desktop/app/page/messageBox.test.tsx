// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDrafts, type Draft } from "./useDrafts";
import { useAgentQueue, useMessageQueue, type QueuedMessage } from "./useMessageQueue";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
beforeEach(() => { root = createRoot(document.createElement("div")); });
afterEach(() => act(() => root.unmount()));

const draft = (text: string): Draft => ({ text, attachments: [], docs: [] });

describe("drafts", () => {
  let box: ReturnType<typeof useDrafts>;
  function Harness({ id }: { id: string | null }) { box = useDrafts(id); return null; }
  const show = (id: string | null) => act(() => root.render(createElement(Harness, { id })));

  it("stay with their conversation", () => {
    show("a");
    act(() => box.setText("for a"));
    show("b");
    expect(box.draft.text).toBe("");
    act(() => box.setText("for b"));
    show("a");
    expect(box.draft.text).toBe("for a");
  });

  it("put a file that finishes loading after a switch where it was attached", () => {
    show("a");
    const { setDocs } = box;
    show("b");
    act(() => setDocs([{ name: "plan.pdf", text: "x", mimeType: "application/pdf" }]));
    expect(box.draft.docs).toEqual([]);
    show("a");
    expect(box.draft.docs).toHaveLength(1);
  });

  it("follow the message box into the conversation the first message creates", () => {
    show(null);
    act(() => box.setText("typed early"));
    const { setText } = box;
    show("new");
    expect(box.draft.text).toBe("typed early");
    act(() => setText("")); // the send that created it clears the box
    expect(box.draft.text).toBe("");
  });
});

describe("messages written while a reply is coming", () => {
  let queue: ReturnType<typeof useMessageQueue>;
  let sent: string[];
  let returned: [string, string][];
  let finish: (() => void)[];
  const send = (id: string, m: QueuedMessage) => new Promise<void>((resolve) => { sent.push(`${id}:${m.text}`); finish.push(resolve); });
  function Harness({ loading }: { loading: string[] }) {
    queue = useMessageQueue({ loadingConvIds: new Set(loading), send, giveBack: (id, m) => { returned.push([id, m.text]); } });
    return null;
  }
  const show = (loading: string[]) => act(async () => root.render(createElement(Harness, { loading })));

  beforeEach(() => { sent = []; returned = []; finish = []; });

  it("go out one at a time, in order, once the reply is done", async () => {
    await show(["a"]);
    await act(async () => { queue.enqueue("a", draft("one")); queue.enqueue("a", draft("two")); });
    expect(sent).toEqual([]);
    await show([]);
    expect(sent).toEqual(["a:one"]);
    await show(["a"]);
    await act(async () => finish[0]());
    expect(sent).toEqual(["a:one"]);
    await show([]);
    expect(sent).toEqual(["a:one", "a:two"]);
    expect(queue.queues).toEqual({});
  });

  it("go back into the box when the reply is stopped or fails", async () => {
    await show(["a", "b"]);
    await act(async () => { queue.enqueue("a", draft("one")); queue.enqueue("a", draft("two")); queue.enqueue("b", draft("other")); });
    await act(async () => queue.returnToBox("a"));
    await show(["b"]);
    expect(sent).toEqual([]);
    expect(returned).toEqual([["a", "one\n\ntwo"]]);
    expect(Object.keys(queue.queues)).toEqual(["b"]);
  });
});

describe("messages written while the agent works", () => {
  let queue: ReturnType<typeof useAgentQueue>;
  let returned: Draft[];
  function Harness() { queue = useAgentQueue((_id, m) => { returned.push(m); }); return null; }
  beforeEach(() => {
    returned = [];
    act(() => root.render(createElement(Harness)));
    act(() => { queue.enqueue("a", draft("one")); queue.enqueue("a", { ...draft("two"), mentions: [{ kind: "file", path: "a.ts" }] }); });
  });

  it("go out one for each run that went well", () => {
    const send = vi.fn();
    act(() => queue.onRunEnd("b", true, send));
    expect(send).not.toHaveBeenCalled();
    act(() => queue.onRunEnd("a", true, send));
    expect(send.mock.calls.map(([m]) => m.text)).toEqual(["one"]);
    act(() => queue.onRunEnd("a", true, send));
    expect(send.mock.calls.map(([m]) => m.text)).toEqual(["one", "two"]);
    expect(queue.queues).toEqual({});
  });

  it("go back into the box together, with what was added with @, when a run didn't", () => {
    const send = vi.fn();
    act(() => queue.onRunEnd("a", false, send));
    expect(send).not.toHaveBeenCalled();
    expect(returned).toEqual([{ ...draft("one\n\ntwo"), mentions: [{ kind: "file", path: "a.ts" }] }]);
    expect(queue.queues).toEqual({});
  });
});
