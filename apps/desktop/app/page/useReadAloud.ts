import { useEffect, useRef } from "react";

interface ReadAloudArgs {
  /** The messages on screen. */
  messages: ReadonlyArray<{ id: string; role: string }>;
  readingId: string | null;
  say: (text: string, messageId: string) => void;
  stop: () => void;
}

const newestSent = (messages: ReadAloudArgs["messages"]) => messages.filter((m) => m.role === "user").at(-1)?.id;

/**
 * The read-aloud button under a message: reads it, or stops when it is the one
 * being read. Reading also ends once its message is no longer on screen, where
 * nothing could stop it, and when a new message is sent.
 */
export function useReadAloud({ messages, readingId, say, stop }: ReadAloudArgs) {
  const sentAtStart = useRef<string | undefined>(undefined);
  const over = readingId !== null &&
    (!messages.some((m) => m.id === readingId) || newestSent(messages) !== sentAtStart.current);

  useEffect(() => {
    if (over) stop();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [over]);

  return function onReadAloud(id: string, text: string) {
    if (readingId === id) {
      stop();
      return;
    }
    sentAtStart.current = newestSent(messages);
    say(text, id);
  };
}
