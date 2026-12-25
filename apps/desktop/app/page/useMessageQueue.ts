import { useCallback, useEffect, useRef, useState } from "react";
import { joinDrafts, type Draft } from "./useDrafts";

export interface QueuedMessage extends Draft {
  id: string;
}

interface MessageQueueArgs {
  /** Conversations with a reply on its way. */
  loadingConvIds: ReadonlySet<string>;
  send: (convId: string, message: QueuedMessage) => Promise<void>;
  /** Puts a message back into the conversation's box, before what's typed there. */
  giveBack: (convId: string, message: Draft) => void;
}

let nextId = 0;

/**
 * Messages written while a reply was still coming, per conversation. They go
 * out one at a time as replies finish, also when another conversation is shown.
 */
export function useMessageQueue({ loadingConvIds, send, giveBack }: MessageQueueArgs) {
  const [queues, setQueues] = useState<Record<string, QueuedMessage[]>>({});
  const sending = useRef(new Set<string>());
  const sendRef = useRef(send);
  sendRef.current = send;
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
    giveBack(convId, back.map(({ text, attachments, docs }) => ({ text, attachments, docs })).reduce(joinDrafts));
  }, [take, giveBack]);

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
