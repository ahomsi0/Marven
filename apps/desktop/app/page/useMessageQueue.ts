import { useCallback, useEffect, useRef, useState } from "react";
import { joinDrafts, type Draft } from "./useDrafts";

export interface QueuedMessage extends Draft {
  id: string;
}

/** Puts a message back into the conversation's box, before what's typed there. */
type GiveBack = (convId: string, message: Draft) => void;

interface MessageQueueArgs {
  /** Conversations with a reply on its way. */
  loadingConvIds: ReadonlySet<string>;
  send: (convId: string, message: QueuedMessage) => Promise<void>;
  giveBack: GiveBack;
}

let nextId = 0;

/** The waiting messages of each conversation. */
function useQueues(giveBack: GiveBack) {
  const [queues, setQueues] = useState<Record<string, QueuedMessage[]>>({});
  const queuesRef = useRef(queues);
  queuesRef.current = queues;

  const enqueue = useCallback((convId: string, draft: Draft) => {
    setQueues((all) => ({ ...all, [convId]: [...(all[convId] ?? []), { ...draft, id: `q-${++nextId}` }] }));
  }, []);

  const take = useCallback((convId: string, id?: string) => {
    setQueues((all) => {
      const { [convId]: queue = [], ...rest } = all;
      const left = id ? queue.filter((m) => m.id !== id) : [];
      return left.length > 0 ? { ...rest, [convId]: left } : rest;
    });
  }, []);

  /** After Stop or a failure nothing more is sent on its own: the queue returns to the box. */
  const returnToBox = useCallback((convId: string, id?: string) => {
    const back = (queuesRef.current[convId] ?? []).filter((m) => !id || m.id === id);
    if (back.length === 0) return;
    take(convId, id);
    giveBack(convId, back.map(({ id: _id, ...draft }): Draft => draft).reduce(joinDrafts));
  }, [take, giveBack]);

  return { queues, queuesRef, enqueue, take, returnToBox };
}

/**
 * Messages written while a reply was still coming, per conversation. They go
 * out one at a time as replies finish, also when another conversation is shown.
 */
export function useMessageQueue({ loadingConvIds, send, giveBack }: MessageQueueArgs) {
  const { queues, enqueue, take, returnToBox } = useQueues(giveBack);
  const sending = useRef(new Set<string>());
  const sendRef = useRef(send);
  sendRef.current = send;

  const [round, setRound] = useState(0);
  useEffect(() => {
    for (const [convId, [next]] of Object.entries(queues)) {
      if (!next || loadingConvIds.has(convId) || sending.current.has(convId)) continue;
      sending.current.add(convId);
      take(convId, next.id);
      void sendRef.current(convId, next).finally(() => {
        sending.current.delete(convId);
        setRound((n) => n + 1);
      });
    }
  }, [queues, loadingConvIds, round, take]);

  return { queues, enqueue, removeQueued: take, returnToBox };
}

/**
 * The same for messages written while the agent works. Each run ends with a
 * call to `onRunEnd`: the next message goes out if it went well. If it was
 * stopped, failed or needs an answer first, they all return to the box.
 */
export function useAgentQueue(giveBack: GiveBack) {
  const { queues, queuesRef, enqueue, take, returnToBox } = useQueues(giveBack);

  const onRunEnd = useCallback((convId: string, wentWell: boolean, send: (message: QueuedMessage) => void) => {
    const next = queuesRef.current[convId]?.[0];
    if (!next) return;
    if (!wentWell) {
      returnToBox(convId);
      return;
    }
    take(convId, next.id);
    send(next);
  }, [queuesRef, take, returnToBox]);

  return { queues, enqueue, removeQueued: take, returnToBox, onRunEnd };
}
