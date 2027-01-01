"use client";

// Mini Me's box: what needs the user, what he can do, and a field. It shows one
// thing at a time (a build, an answer, or the quick jobs), with a timer that
// has ended always on top.

import type { RefObject } from "react";
import { Icon } from "@/app/components/marven/Icons";
import { IconButton } from "@/app/components/marven/IconButton";
import type { BrainReply } from "@/hooks/useCompanionBrain";
import type { BuildView } from "@/hooks/useCompanionBuild";
import { ModelQuestionCard } from "@/app/components/marven/ModelQuestionCard";
import type { useModelQuestion } from "@/hooks/useModelQuestion";
import { plainSummary } from "@/lib/companion/buildRun";
import { BUBBLE_HIT_OUTSET } from "@/lib/companion/hitRects";
import type { AgentWaiting } from "@/lib/companion/bridge";
import type { CompanionTimer } from "@/lib/companion/timers";
import { useT } from "@/lib/i18n";
import { sayApproval } from "@/lib/notch/ask";
import { AnswerButtons, QuestionHeader, type AnswerHandlers } from "./AnswerView";
import { BuildBody, BuildButtons, useBuildTitle, type BuildCardHandlers } from "./BuildCard";
import { BoxCard, BoxHeader, cardButton } from "./boxParts";
import { IdleView, type IdleHandlers } from "./IdleView";
import { TimerCard } from "./TimerCard";

interface Props {
  /** The tallest the box may be: what fits on the screen above him. */
  maxHeight: number;
  question: string | null;
  reply: BrainReply | null;
  busy: boolean;
  /** He is reading aloud. */
  speaking: boolean;
  answerHandlers: AnswerHandlers;
  listening: boolean;
  onTalk: () => void;
  /** A voice problem (e.g. mic permission denied); typing still works. */
  notice: string | null;
  draft: string;
  /** Live speech-to-text while listening; shown as the input placeholder. */
  interim: string;
  inputRef: RefObject<HTMLInputElement | null>;
  onDraftChange: (text: string) => void;
  onSubmit: () => void;
  /** Stop the answer under way. */
  onStop: () => void;
  onClose: () => void;
  onOpenSettings: () => void;
  /** The user pressed inside the box: make the window focusable so they can type. */
  onEngage: () => void;
  build: BuildView | null;
  /** The build has the box (the host decides when); otherwise it is a line above the answer. */
  showBuild: boolean;
  /** Put the answer away and show the build behind it. */
  onShowBuild: () => void;
  buildHandlers: BuildCardHandlers;
  agentWaiting: AgentWaiting | null;
  timers: { running: CompanionTimer[]; ended: CompanionTimer[]; now: number };
  onTimerDone: (timer: CompanionTimer) => void;
  onTimerMore: (timer: CompanionTimer) => void;
  canPreview: boolean;
  idleHandlers: IdleHandlers;
  /** "Which model should I use?", before he starts on a request. */
  modelQuestion: Pick<ReturnType<typeof useModelQuestion>, "question" | "choose" | "showAll" | "cancel">;
  /** He is listening for "Hey Marven", so an answer can be said. */
  canSay: boolean;
  /** What he heard instead of an answer to his build's question. */
  misheard: string;
}

export function SpeechBubble(props: Props) {
  const { question, reply, busy, draft, listening, notice, showBuild, onClose, timers } = props;
  const { t } = useT();
  const buildTitle = useBuildTitle();
  // An approval comes first; the question is there again after it.
  const asking = showBuild && props.build?.approval ? null : props.modelQuestion.question;
  const build = showBuild && !asking ? props.build : null;
  const behind = showBuild ? null : props.build;
  const answering = !build && !asking && (busy || !!reply);
  const idle = !build && !answering && !asking;
  // A timer that has ended, and nothing else: just the card. The field stays while
  // the user is typing or talking, so a timer can't take their words away.
  const onlyTimer = idle && timers.ended.length > 0 && !draft && !listening;
  const running = build?.phase === "preparing" || build?.phase === "running";
  // Near the top of the screen the box is short: the buttons scroll with the
  // text then, or there would be hardly any room left to read it.
  const buttonsScroll = props.maxHeight < SHORT_BOX && !build?.approval;
  const buttons = (
    <>
      {build && <BuildButtons view={build} handlers={props.buildHandlers} />}
      {answering && <AnswerButtons reply={reply} busy={busy} speaking={props.speaking} handlers={props.answerHandlers} onClose={onClose} />}
    </>
  );

  return (
    <div
      data-hit
      // Linux window shape: keep room for the shadow-lg below (see BUBBLE_HIT_OUTSET).
      data-hit-outset={BUBBLE_HIT_OUTSET}
      onPointerDown={props.onEngage}
      style={{ maxHeight: props.maxHeight }}
      className="pop-in relative flex w-[330px] flex-col rounded-2xl border border-[var(--m-border-subtle)] bg-[var(--m-bg)] p-3 text-row text-[var(--m-text)] shadow-lg"
    >
      {answering && question ? (
        <QuestionHeader question={question} onClose={onClose} />
      ) : (
        !onlyTimer && (
          <BoxHeader
            label={t(!running ? "companion.box.ready" : build.edit ? "companion.box.changing" : "companion.box.building")}
            working={running}
            onSettings={props.onOpenSettings}
            onClose={onClose}
          />
        )
      )}
      {/* Wider than its text, so a focus ring or a shifted button isn't cut off. The
          scroll bar's 6px are the rest of the end padding. */}
      <div className="marven-scroll -mx-3 -my-1 min-h-0 space-y-2.5 overflow-y-auto ps-3 pe-1.5 py-1">
        {timers.ended.map((timer) => (
          <TimerCard key={timer.id} timer={timer} onDone={() => props.onTimerDone(timer)} onMore={() => props.onTimerMore(timer)} />
        ))}
        {asking && (
          <ModelQuestionCard
            question={asking}
            canSay={props.canSay}
            onChoose={props.modelQuestion.choose}
            onMore={props.modelQuestion.showAll}
            onCancel={props.modelQuestion.cancel}
          />
        )}
        {build && <BuildBody view={build} />}
        {build?.approval?.whole && props.canSay && <p className="text-caption text-[var(--m-text-muted)]">{sayApproval(props.misheard)}</p>}
        {answering && behind && (
          <BoxCard title={buildTitle(behind)} action={busy ? undefined : <button type="button" onClick={props.onShowBuild} className={cardButton}>{t("companion.box.show")}</button>} />
        )}
        {answering && reply?.text && (
          <p dir="auto" aria-live="polite" aria-busy={busy} className="whitespace-pre-wrap break-words">{plainSummary(reply.text)}</p>
        )}
        {idle && !onlyTimer && (
          <IdleView agentWaiting={props.agentWaiting} timers={timers.running} now={timers.now} canPreview={props.canPreview} handlers={props.idleHandlers} />
        )}
        {buttonsScroll && buttons}
      </div>
      {!buttonsScroll && buttons}
      {!onlyTimer && !build?.approval && (
        <form
          className="on-raised mt-2.5 flex shrink-0 items-center gap-1 rounded-xl border border-transparent bg-[var(--m-surface-2)] p-1 ps-3 transition-colors focus-within:border-[var(--m-accent)]"
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.trim()) props.onSubmit();
          }}
        >
          <input
            ref={props.inputRef}
            value={draft}
            onChange={(e) => props.onDraftChange(e.target.value)}
            placeholder={listening ? props.interim || t("companion.listening") : t(answering ? "companion.box.askMore" : "companion.placeholder")}
            className="min-w-0 flex-1 bg-transparent text-row outline-none placeholder:text-[var(--m-text-faint)]"
            aria-label={t("companion.inputLabel")}
          />
          <IconButton
            icon={listening ? "microphone-fill" : "microphone"}
            label={t(listening ? "companion.box.stopListening" : "companion.box.talk")}
            pressed={listening}
            onClick={props.onTalk}
          />
          {busy ? (
            <button type="button" onClick={props.onStop} aria-label={t("companion.box.stop")} title={t("companion.box.stop")} className={roundButton}>
              <Icon name="stop-fill" />
            </button>
          ) : (
            <button type="submit" disabled={!draft.trim()} aria-label={t("companion.box.send")} title={t("companion.box.send")} className={roundButton}>
              <Icon name="arrow-up" />
            </button>
          )}
        </form>
      )}
      {notice && <p role="status" className="mt-1.5 max-h-12 shrink-0 overflow-y-auto text-caption text-[var(--m-text-muted)]">{notice}</p>}
      {/* tail pointing down at the character */}
      <div aria-hidden className="absolute -bottom-[7px] left-1/2 h-3 w-3 -translate-x-1/2 rotate-45 rounded-br-[3px] border-b border-r border-[var(--m-border-subtle)] bg-[var(--m-bg)]" />
    </div>
  );
}

/** A box shorter than this (px) scrolls its buttons too. */
const SHORT_BOX = 230;

const roundButton =
  "flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--m-accent)] text-[var(--m-bg)] transition hover:opacity-90 active:scale-95 disabled:bg-[var(--m-surface-3)] disabled:text-[var(--m-text-faint)]";
