// What Marven asks, as the pill shows it.

import i18n from "@/lib/i18n";
import { choiceId, shownChoices, type ModelQuestion } from "@/hooks/useModelQuestion";
import { notchLine, type NotchStatus } from "./status";
import { agentWork, type ApprovalAsk } from "./work";
import type { AgentMessage } from "@/types";

const t = (key: string, params?: Record<string, unknown>) => (i18n.t as unknown as (key: string, params?: Record<string, unknown>) => string)(key, params);

/** What the agent is doing: its own words, or the step it is on and how many there are. */
export function agentStatus(last: AgentMessage | undefined, folder: string) {
  const reply = last?.role === "assistant" ? last : undefined;
  const { label, tasks } = agentWork(reply?.toolCalls, !!reply?.content);
  const now = label ? t(label.key, label.params) : undefined;
  return {
    title: t("notch.workingOn", { name: folder }),
    text: tasks?.title ?? now,
    note: tasks ? now : undefined,
    step: tasks ? t("notch.stepOf", { n: tasks.n, total: tasks.total }) : undefined,
  };
}

/** The question read aloud. It doesn't say "approve", which the microphone could hear. */
export const spokenApproval = (ask: ApprovalAsk) => `${t(`companion.build.ask.${ask.kind}`)} ${ask.whole ? ask.detail : ""}`.trim();

/** `canSay`: Marven is listening, so the answer can be spoken. */
export function approvalStatus(ask: ApprovalAsk, folder: string, canSay: boolean): NotchStatus {
  return {
    state: "approval",
    id: ask.id,
    title: t(`companion.build.ask.${ask.kind}`),
    // As it is: taking out what looks like formatting would show another command.
    text: ask.whole ? ask.detail : ask.detail.replace(/\s+/g, " ").trim().slice(0, 280),
    note: folder ? t("notch.workingOn", { name: folder }) : undefined,
    answerable: ask.whole,
    hint: ask.whole ? (canSay ? t("notch.sayApproval") : undefined) : t("notch.readFirst"),
  };
}

export function modelStatus(question: ModelQuestion, canSay: boolean): NotchStatus {
  if (!question.choices) return { state: "thinking", text: `“${notchLine(question.text, 120)}”` };
  const shown = shownChoices(question);
  return {
    state: "choose",
    id: question.id,
    text: t(question.missed ? "notch.missed" : canSay ? "notch.sayModel" : "notch.press"),
    note: `“${notchLine(question.text, 120)}”`,
    options: shown.map((c) => ({ id: choiceId(c), label: c.name, hint: c.by })),
    more: shown.length < question.choices.length,
  };
}
