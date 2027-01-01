"use client";

// "Which model should I use?", asked before a spoken request or one of Mini
// Me's is sent. Only models that can be used are offered.

import { useCallback, useEffect, useRef, useState } from "react";
import { asksForModel, loadUsableModels, setAsksForModel, type ModelChoice, type ModelKind, type ModelPick } from "@/lib/usableModels";
import { isStopCommand } from "@/lib/voice/stopCommand";
import { namedModel } from "@/lib/voice/answers";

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
  /** Something was said that isn't one of them. */
  missed: boolean;
}

export type ModelAnswer = { pick: ModelPick | null } | "cancelled" | "late" | "replaced";

export const choiceId = (c: ModelPick) => `${c.provider}:${c.model}`;
export const shownChoices = (q: ModelQuestion) => (q.all ? q.choices : q.choices?.filter((c) => c.first)) ?? [];

export function useModelQuestion() {
  const [question, setQuestion] = useState<ModelQuestion | null>(null);
  const openRef = useRef<{ question: ModelQuestion; done: (answer: ModelAnswer) => void; timer: number } | null>(null);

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
      const asked: ModelQuestion = { id: `model-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, kind, text, choices: null, all: false, missed: false };
      const timer = window.setTimeout(() => finish("late"), ANSWER_MAX_MS);
      openRef.current = { question: asked, done, timer };
      setQuestion(asked);
      const still = () => openRef.current?.question.id === asked.id;
      loadUsableModels(kind, current).then(
        (choices) => {
          if (!still()) return;
          if (choices.length > 1) return change({ choices });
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
    const choice = named(text, true);
    if (choice) { choose(choiceId(choice)); return true; }
    if (text.trim().split(/\s+/).length > 4) return false;
    change({ missed: true });
    return true;
  }, [change, choose, finish]);

  /** Whether words that weren't said to him are an answer all the same. */
  const isAnswer = useCallback((text: string) => !!named(text, false), []);
  const isOpen = useCallback(() => !!openRef.current, []);
  const showAll = useCallback(() => change({ all: true }), [change]);
  const cancel = useCallback(() => finish("cancelled"), [finish]);

  /** Something else was asked for: its request isn't sent. */
  const drop = useCallback(() => finish("replaced"), [finish]);

  return { question, ask, choose, heard, isAnswer, isOpen, showAll, cancel, drop };
}
