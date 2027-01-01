"use client";

// "Which model should I use?", asked before a spoken request or one of Mini
// Me's is sent. Only models that can be used are offered.

import { useCallback, useEffect, useRef, useState } from "react";
import { asksForModel, loadUsableModels, setAsksForModel, type ModelChoice, type ModelKind, type ModelPick } from "@/lib/usableModels";
import { isStopCommand } from "@/lib/voice/stopCommand";
import { isQuestion, namedModel } from "@/lib/voice/answers";
import { couldBeAnswer, isLongForAnswer, type AskedAloud } from "@/lib/voice/misheard";

/** Left unanswered this long, the request isn't sent. */
const ANSWER_MAX_MS = 90_000;

export interface ModelQuestion {
  id: string;
  kind: ModelKind;
  /** The request it is for. */
  text: string;
  /** Null while they are being looked up. */
  choices: ModelChoice[] | null;
  /** "More models" was pressed. */
  all: boolean;
  /** What was said that isn't one of them. */
  missed: string;
}

export type ModelAnswer = { pick: ModelPick | null } | "cancelled" | "late" | "replaced";

export const choiceId = (c: ModelPick) => `${c.provider}:${c.model}`;
export const shownChoices = (q: ModelQuestion) => (q.all ? q.choices : q.choices?.filter((c) => c.first)) ?? [];

export function useModelQuestion() {
  const [question, setQuestion] = useState<ModelQuestion | null>(null);
  const openRef = useRef<{ question: ModelQuestion; done: (answer: ModelAnswer) => void; timer: number; listedAt: number } | null>(null);

  const change = useCallback((patch: Partial<ModelQuestion>) => {
    if (!openRef.current) return;
    openRef.current.question = { ...openRef.current.question, ...patch };
    setQuestion(openRef.current.question);
  }, []);

  const finish = useCallback((answer: ModelAnswer) => {
    const open = openRef.current;
    if (!open) return;
    openRef.current = null;
    window.clearTimeout(open.timer);
    setQuestion(null);
    open.done(answer);
  }, []);

  useEffect(() => () => {
    if (openRef.current) window.clearTimeout(openRef.current.timer);
    openRef.current = null;
  }, []);

  /**
   * Resolves with the model to use; `pick` is null to go on with the one in use,
   * when he isn't to ask or there is nothing to choose. A question that was
   * still open ends as "replaced".
   */
  const ask = useCallback((kind: ModelKind, text: string, current?: ModelPick): Promise<ModelAnswer> => {
    finish("replaced");
    if (!asksForModel()) return Promise.resolve({ pick: null });
    return new Promise((done) => {
      const asked: ModelQuestion = { id: `model-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, kind, text, choices: null, all: false, missed: "" };
      const timer = window.setTimeout(() => finish("late"), ANSWER_MAX_MS);
      openRef.current = { question: asked, done, timer, listedAt: 0 };
      setQuestion(asked);
      const still = () => openRef.current?.question.id === asked.id;
      loadUsableModels(kind, current).then(
        (choices) => {
          if (!still()) return;
          if (choices.length > 1) {
            openRef.current!.listedAt = Date.now();
            return change({ choices });
          }
          finish({ pick: choices[0] ?? null });
        },
        () => { if (still()) finish({ pick: null }); },
      );
    });
  }, [change, finish]);

  /** A model was pressed. `always`: don't ask again. */
  const choose = useCallback((id: string, always = false) => {
    const choice = openRef.current?.question.choices?.find((c) => choiceId(c) === id);
    if (!choice) return;
    if (always) setAsksForModel(false);
    finish({ pick: { provider: choice.provider, model: choice.model } });
  }, [finish]);

  const named = (text: string, called: boolean) => {
    const q = openRef.current?.question;
    return q?.choices ? namedModel(text, shownChoices(q), q.choices, called) : null;
  };

  /** True when what was said was for the question; anything longer is a request of its own. */
  const heard = useCallback((text: string): boolean => {
    if (!openRef.current) return false;
    if (isStopCommand(text)) { finish("cancelled"); return true; }
    // The same choice that made overheard words count.
    const choice = named(text, false) ?? named(text, true);
    if (choice) { choose(choiceId(choice)); return true; }
    if (isLongForAnswer(text)) return false;
    const missed = couldBeAnswer(text);
    if (missed) change({ missed });
    return true;
  }, [change, choose, finish]);

  /** The question, for words that weren't said to him; null when they began before its list was up. */
  const asked = useCallback((saidAt: number): AskedAloud | null => {
    const open = openRef.current;
    if (!open?.question.choices || saidAt < open.listedAt) return null;
    return {
      id: open.question.id,
      answer(text, first = "") {
        const choice = isQuestion(first) ? null : named(text, false);
        return choice && choiceId(choice);
      },
      missed(text) {
        const heard = couldBeAnswer(text);
        if (heard) change({ missed: heard });
      },
    };
  }, [change]);
  const isOpen = useCallback(() => !!openRef.current, []);
  const showAll = useCallback(() => change({ all: true }), [change]);
  const cancel = useCallback(() => finish("cancelled"), [finish]);

  /** Something else was asked for: its request isn't sent. */
  const drop = useCallback(() => finish("replaced"), [finish]);

  return { question, ask, choose, heard, asked, isOpen, showAll, cancel, drop };
}
