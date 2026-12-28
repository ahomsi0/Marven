import { useCallback, useLayoutEffect, useRef, useState, type SetStateAction } from "react";
import type { DocAttachment, ImageAttachment, Mention } from "@/types";

/** What's in a conversation's message box and not sent yet. */
export interface Draft {
  text: string;
  attachments: ImageAttachment[];
  docs: DocAttachment[];
  /** What was added with @ (agents only). */
  mentions?: Mention[];
}

const EMPTY: Draft = { text: "", attachments: [], docs: [] };
/** Typed before any conversation exists. */
const NONE = "";

export const draftIsEmpty = (d: Draft) => !d.text.trim() && d.attachments.length === 0 && d.docs.length === 0 && !d.mentions?.length;

/** Two unsent messages in one box: nothing of either is lost. */
export function joinDrafts(a: Draft, b: Draft): Draft {
  return {
    text: [a.text, b.text].filter((text) => text.trim()).join("\n\n"),
    attachments: [...a.attachments, ...b.attachments],
    docs: [...a.docs, ...b.docs],
    mentions: [...(a.mentions ?? []), ...(b.mentions ?? [])],
  };
}

/**
 * The message box of each conversation, chat or agent. The setters belong to
 * the conversation shown when they were handed out, so a file that finishes
 * loading after a switch still lands where it was attached.
 */
export function useDrafts(conversationId: string | null) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const key = conversationId ?? NONE;

  // The first message creates its conversation; what else was in the box goes along.
  const adoptedBy = useRef<string | null>(null);
  const previousKey = useRef(key);
  useLayoutEffect(() => {
    const before = previousKey.current;
    previousKey.current = key;
    if (key === NONE) adoptedBy.current = null;
    if (before !== NONE || key === NONE) return;
    adoptedBy.current = key;
    setDrafts(({ [NONE]: typed, ...rest }) => (typed && !draftIsEmpty(typed) ? { ...rest, [key]: joinDrafts(rest[key] ?? EMPTY, typed) } : rest));
  }, [key]);

  const updateDraft = useCallback((id: string, change: (draft: Draft) => Draft) => {
    const target = id === NONE ? adoptedBy.current ?? NONE : id;
    setDrafts((all) => {
      const before = all[target] ?? EMPTY;
      const next = change(before);
      return next === before ? all : { ...all, [target]: next };
    });
  }, []);

  const setField = useCallback(<K extends keyof Draft>(field: K, value: SetStateAction<Draft[K]>) => {
    updateDraft(key, (draft) => ({
      ...draft,
      [field]: typeof value === "function" ? (value as (prev: Draft[K]) => Draft[K])(draft[field]) : value,
    }));
  }, [key, updateDraft]);
  const setText = useCallback((value: SetStateAction<string>) => setField("text", value), [setField]);
  const setAttachments = useCallback((value: SetStateAction<ImageAttachment[]>) => setField("attachments", value), [setField]);
  const setDocs = useCallback((value: SetStateAction<DocAttachment[]>) => setField("docs", value), [setField]);

  const setMentions = useCallback((value: SetStateAction<Mention[]>) => {
    updateDraft(key, (draft) => ({ ...draft, mentions: typeof value === "function" ? value(draft.mentions ?? []) : value }));
  }, [key, updateDraft]);

  const dropDraft = useCallback((id: string) => setDrafts(({ [id]: _dropped, ...rest }) => rest), []);

  return { drafts, draft: drafts[key] ?? EMPTY, setText, setAttachments, setDocs, setMentions, updateDraft, dropDraft };
}
