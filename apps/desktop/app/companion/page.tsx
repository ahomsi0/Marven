"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CompanionSprite } from "./CompanionSprite";
import { SpeechBubble } from "./SpeechBubble";
import { useCompanionPointer } from "./useCompanionPointer";
import { useCompanionHitRects } from "./useCompanionHitRects";
import { useCompanionTimers } from "./useCompanionTimers";
import { useCompanionBrain, type BrainEvent, type BubbleAction } from "@/hooks/useCompanionBrain";
import { isBuildActive, useCompanionBuild, type BuildAttention } from "@/hooks/useCompanionBuild";
import { useMisheard } from "@/hooks/useMisheard";
import { approvalAsked, askedTogether, couldBeAnswer } from "@/lib/voice/misheard";
import { useModelQuestion } from "@/hooks/useModelQuestion";
import { useOwnSpeech } from "@/hooks/useOwnSpeech";
import { useVoice } from "@/hooks/useVoice";
import { keepPick } from "@/lib/modelPrefs";
import { asksForModel, type ModelKind, type ModelPick } from "@/lib/usableModels";
import { approvalAnswer } from "@/lib/voice/answers";
import type { QueuedJob } from "@/lib/companion/queue";
import { stopSpeaking } from "@/lib/speak";
import { initialState, reduce, type BehaviourEvent, type BehaviourState, type Strip } from "@/lib/companion/behaviour";
import { useT } from "@/lib/i18n";
import { voiceNotice } from "@/lib/companion/voiceNotice";
import { DEFAULT_LOOK, parseLook } from "@/lib/companion/look";
import { projectNameFor } from "@/lib/companion/brain";
import { timerName, type CompanionTimer } from "@/lib/companion/timers";
import { loadThread, matchProject, projectDisplayName } from "@/lib/companion/project";
import { DEFAULT_COMPANION_SETTINGS, getCompanionBridge, getCompanionPlatform, type AgentWaiting, type CompanionPosition, type CompanionSettings, type CompanionSettingsPage } from "@/lib/companion/bridge";

/** His box grows up to this (px), if that much fits on the screen above him. */
const BOX_MAX_HEIGHT = 304;
/** Kept free of the room above him: the gap to his head and the box's shadow. */
const BOX_MARGIN = 16;
const MORE_TIME_MS = 5 * 60_000;
/** A timer that ended longer ago (Marven was closed) is shown, not said aloud. */
const TIMER_SAY_MS = 60_000;
/** Writes close together reload the preview once. */
const PREVIEW_RELOAD_MS = 300;
/** Left alone this long, Mini Me sits down and stays seated. */
const REST_AFTER_MS = 120_000;
/** A voice-opened bubble that heard nothing closes itself after this. */
const VOICE_IDLE_CLOSE_MS = 4000;
/** A talk goes on with the model picked for it this long. */
const KEEP_PICK_MS = 30 * 60_000;


export default function CompanionPage() {
  const { t } = useT();
  const bridge = useMemo(getCompanionBridge, []);
  // Linux shapes the window to the [data-hit] elements instead of forwarding mouse moves.
  const shapeWindow = useMemo(() => getCompanionPlatform() === "linux", []);
  const rootRef = useRef<HTMLElement>(null);
  useCompanionHitRects(bridge, shapeWindow, rootRef);
  const [settings, setSettings] = useState<CompanionSettings>(DEFAULT_COMPANION_SETTINGS);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  // Keyed on content, not identity: every settings push is a new object.
  const lookKey = JSON.stringify(settings.look ?? null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const look = useMemo(() => (settings.look ? parseLook(settings.look) : DEFAULT_LOOK), [lookKey]);
  const behaviourRef = useRef<BehaviourState>(initialState(Date.now()));
  const [behaviour, setBehaviour] = useState<BehaviourState>(behaviourRef.current);
  const [facing, setFacing] = useState<1 | -1>(1);
  const stripRef = useRef<Strip>({ minX: 0, maxX: 0 });
  const xRef = useRef(0);
  const [bubbleOpen, setBubbleOpen] = useState(false);
  const bubbleOpenRef = useRef(false);
  bubbleOpenRef.current = bubbleOpen;
  const [boxSpace, setBoxSpace] = useState(BOX_MAX_HEIGHT + BOX_MARGIN);
  const [agentWaiting, setAgentWaiting] = useState<AgentWaiting | null>(null);
  // The preview panel docks beside the bubble (main needs its rect as it
  // changes size) and closes when the bubble closes.
  const bubbleBoxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!bridge) return;
    const el = bubbleBoxRef.current;
    if (!bubbleOpen || !el) {
      bridge.setBubbleRect(null);
      return;
    }
    const report = () => {
      const r = el.getBoundingClientRect();
      bridge.setBubbleRect({ x: r.x, y: r.y, width: r.width, height: r.height });
    };
    report();
    const observer = new ResizeObserver(report);
    observer.observe(el);
    return () => observer.disconnect();
  }, [bridge, bubbleOpen]);
  const [draft, setDraft] = useState("");
  const [interim, setInterim] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const noticeShownRef = useRef(false);
  const openedByVoiceRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const dispatch = useCallback(
    (event: BehaviourEvent) => {
      const { state, effect } = reduce(behaviourRef.current, { rand: Math.random, ...event } as BehaviourEvent);
      behaviourRef.current = state;
      setBehaviour(state);
      if (effect.stop) bridge?.stop();
      if (effect.walkTo !== undefined) bridge?.walkTo(effect.walkTo);
      if (effect.returnHome) bridge?.returnHome();
    },
    [bridge],
  );

  // ── Which model ────────────────────────────────────────────────────────────
  const modelQuestion = useModelQuestion();
  const talkPickRef = useRef<{ pick: ModelPick; until: number } | null>(null);
  const projectPicksRef = useRef(new Map<string, ModelPick>());
  async function askModel(kind: ModelKind, request: string, before?: ModelPick | null): Promise<ModelPick | null | "cancelled"> {
    const answer = await modelQuestion.ask(kind, request, before ?? undefined);
    if (typeof answer === "string") {
      // Not done, so the words stay. (A question is just followed by the next one.)
      if (answer === "late" || (answer === "replaced" && kind === "agent")) {
        setDraft((typed) => typed || request);
        setNotice(t("voiceRequests.notSent"));
      }
      return "cancelled";
    }
    // "Don't ask again" was ticked: this one from now on, in Marven too.
    if (answer.pick && !asksForModel()) keepPick(kind, answer.pick);
    return answer.pick;
  }
  async function pickForTalk(request: string) {
    const kept = talkPickRef.current;
    talkPickRef.current = null;
    // Not to ask means: whichever is in use in Marven.
    if (!asksForModel()) return null;
    const pick = kept && Date.now() < kept.until ? kept.pick : await askModel("chat", request, kept?.pick);
    if (pick && pick !== "cancelled" && asksForModel()) talkPickRef.current = { pick, until: Date.now() + KEEP_PICK_MS };
    return pick;
  }
  /** A new site asks each time, a change only the first time for its project. */
  async function startJob(job: QueuedJob) {
    const root = job.kind === "edit" ? getProject()?.root : undefined;
    if (root && pickFor(root)) return void buildSubmit(job);
    const pick = await askModel("agent", job.request);
    if (pick !== "cancelled") buildSubmit({ ...job, pick });
  }
  const pickFor = (root: string) => (asksForModel() && projectPicksRef.current.get(root)) || null;

  // ── Brain and voice ────────────────────────────────────────────────────────
  const voiceRef = useRef<{ pause: () => void; resume: () => void }>({ pause: () => {}, resume: () => {} });
  const { speaking, setSpeaking, interrupted } = useOwnSpeech(voiceRef);
  // Destructured so the callbacks below depend on the hook's stable functions,
  // not on the object it returns (which is new every render).
  const { reply, question, busy, send, retry, stop: stopAnswer, dismiss, thread, announce, say, readAloud, stopReading, setProject, getProject, forgetCurrentProject, recordExchange } =
    useCompanionBrain({
      speakReplies: settings.speak,
      personality: settings.personality,
      onEvent: (e: BrainEvent) => {
        // It didn't work out: Retry may be with another one.
        if (e === "failed") talkPickRef.current = null;
        dispatch({ type: e, now: Date.now(), boxClosed: !bubbleOpenRef.current });
      },
      onSpeakingChange: setSpeaking,
      onTimer: (ms, request) => timers.start(ms, timerName(request)),
      // Once the model is known, a build or a change starts (or queues) straight away.
      onBuild: (request, name) => void startJob({ kind: "build", request, name }),
      onEdit: (request) => void startJob({ kind: "edit", request }),
      chooseModel: pickForTalk,
      onPreview: (query) => void showProjectPreviewRef.current(query),
      onCorrection: (kind, previous) => {
        if (kind === "stop") {
          if (!buildStop()) announce(t("companion.nothingToStop"));
          else dispatch({ type: "failed", now: Date.now() });
          return;
        }
        buildStop();
        // "No, make a new one" after a change: the change becomes a new project.
        if (kind === "new-instead" && previous?.kind === "edit") {
          void startJob({ kind: "build", request: previous.request, name: projectNameFor(previous.request) });
        }
      },
      isJobRunning: () => isBuildActive(buildViewRef.current),
    });

  // The preview reloads once after a burst of file writes.
  const previewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reloadPreviewSoon = useCallback(() => {
    if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
    previewTimerRef.current = setTimeout(() => {
      previewTimerRef.current = null;
      bridge?.previewReload();
    }, PREVIEW_RELOAD_MS);
  }, [bridge]);
  useEffect(() => () => {
    if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
  }, []);

  // ── Builds and changes ─────────────────────────────────────────────────────
  const {
    view: build,
    submit: buildSubmit,
    stop: buildStop,
    answer: buildAnswer,
    clear: buildClear,
  } = useCompanionBuild({
    projectsDir: settings.projectsDir,
    speakReplies: settings.speak,
    onSpeakingChange: setSpeaking,
    onAttention: (reason: BuildAttention) => {
      // Bring the bubble up without stealing focus, then react.
      if (!bubbleOpenRef.current) openBubble(false);
      const now = Date.now();
      if (reason === "done") dispatch({ type: "succeeded", now });
      else if (reason === "failed" || reason === "blocked") {
        // The next try may be with another model. What is queued was asked for with this one.
        const root = getProject()?.root;
        if (root && !buildViewRef.current?.queue.length) projectPicksRef.current.delete(root);
        dispatch({ type: "failed", now });
      }
      else dispatch({ type: "talking", now });
    },
    getProject,
    // The folder is Mini Me's current project: a follow-up change edits it.
    pickFor,
    onFolderReady: (root, name, pick) => {
      setProject(root, name);
      if (pick) projectPicksRef.current.set(root, pick);
    },
    onProjectGone: () => forgetCurrentProject(),
    onFileWritten: reloadPreviewSoon,
    // So a follow-up in chat knows what was built (or changed).
    onDone: ({ request, name, summary, edit }) => {
      recordExchange(request, [t(edit ? "companion.build.editDoneTitle" : "companion.build.doneTitle", { name }), summary].filter(Boolean).join(". "));
      bridge?.previewReload();
    },
  });
  const buildViewRef = useRef(build);
  buildViewRef.current = build;
  // While a project is built or changed he paints (a roller on a canvas), between
  // answering anything else; he stops when the run ends.
  const buildActive = isBuildActive(build);
  useEffect(() => {
    dispatch({ type: buildActive ? "building" : "build-ended", now: Date.now() });
  }, [buildActive, dispatch]);
  const buildNeedsUser = !!build?.approval;
  // The build takes the bubble when it needs the user, or when there's no reply to show.
  const showBuild = !!build && (buildNeedsUser || (!reply && !busy));
  const buildWorking = showBuild && isBuildActive(build) && !buildNeedsUser;
  const replyRef = useRef(reply);
  replyRef.current = reply;
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const showBuildRef = useRef(showBuild);
  showBuildRef.current = showBuild;

  const focusInput = useCallback(() => {
    bridge?.setFocusable(true);
    setTimeout(() => inputRef.current?.focus(), 50);
  }, [bridge]);

  const openBubble = useCallback(
    (focus: boolean, viaVoice = false) => {
      setBubbleOpen(true);
      noticeShownRef.current = false;
      openedByVoiceRef.current = viaVoice;
      dispatch({ type: "interact", now: Date.now() });
      dispatch({ type: "bubble-open", now: Date.now() });
      // Opened again while he was still working on an answer.
      if (busyRef.current) dispatch({ type: "thinking", now: Date.now() });
      if (focus) focusInput();
    },
    [dispatch, focusInput],
  );

  const closeBubble = useCallback(() => {
    setBubbleOpen(false);
    setDraft("");
    setNotice(null);
    openedByVoiceRef.current = false;
    bridge?.setFocusable(false);
    const asking = modelQuestion.isOpen();
    modelQuestion.cancel();
    // An answer under way carries on, and is there the next time he is pressed; only Stop ends it.
    if (busyRef.current && !asking) return;
    dismiss();
    // Forget a build result once it has been seen; a running build carries on.
    if (showBuildRef.current) buildClear();
    dispatch({ type: "bubble-close", now: Date.now() });
  }, [dismiss, buildClear, bridge, dispatch, modelQuestion.isOpen, modelQuestion.cancel]); // eslint-disable-line react-hooks/exhaustive-deps -- the rest of modelQuestion is new every render

  // ── Timers ─────────────────────────────────────────────────────────────────
  const timerTitle = (timer: CompanionTimer) => (timer.name ? t("companion.timer.upNamed", { name: timer.name }) : t("companion.timer.up"));
  const timers = useCompanionTimers((timer) => {
    if (!bubbleOpenRef.current) openBubble(false);
    // While he is answering, he keeps the pose and the voice for that.
    if (busyRef.current) return;
    dispatch({ type: "succeeded", now: Date.now() });
    if (Date.now() - timer.endsAt < TIMER_SAY_MS) say(timerTitle(timer));
  });
  /** An ended timer was dealt with: the box goes too if that was all it was open for. */
  const putTimerAway = (timer: CompanionTimer) => {
    timers.remove(timer.id);
    if (timers.ended.length <= 1 && !reply && !busy && !build && !agentWaiting && !draft && !modelQuestion.isOpen() && voiceState !== "command-listening") closeBubble();
  };

  // ── Preview of his last project, offered only while its folder is there ────
  const [canPreview, setCanPreview] = useState(false);
  useEffect(() => {
    const root = getProject()?.root;
    if (!bubbleOpen || !bridge || !root) {
      setCanPreview(false);
      return;
    }
    let current = true;
    const folder = (p: string) => p.split(/[\\/]/).filter(Boolean).pop();
    void bridge.listProjects().then((all) => current && setCanPreview(all.some((p) => folder(p.root) === folder(root))));
    return () => { current = false; };
  }, [bridge, bubbleOpen, build?.phase, getProject]);

  // ── Open in Marven ─────────────────────────────────────────────────────────
  // The project's thread goes to Marven, which returns to the Agent
  // conversation already on that folder (one per project) or makes one.
  const openProjectInMarven = useCallback(
    async (root: string, fallbackRequest?: string) => {
      if (!bridge) return;
      const thread = loadThread(localStorage, root);
      const messages = thread.length ? thread : fallbackRequest ? [{ role: "user" as const, content: fallbackRequest }] : [];
      if (messages.length === 0) return;
      const result = await bridge.openInMarven(messages, "agent", { workspaceRoot: root });
      if (result.ok) closeBubble();
      else setNotice(t(result.reason === "busy" ? "companion.build.marvenBusy" : "companion.build.handOffRefused"));
    },
    [bridge, closeBubble, t],
  );
  // ── "Show me the preview of …" ─────────────────────────────────────────────
  // Finds the project the words name in the projects folder (the current one
  // when they name none), shows it in the preview panel beside the bubble, and
  // makes it the current project, so a change after this edits it.
  const showProjectPreview = useCallback(
    async (query: string) => {
      if (!bubbleOpenRef.current) openBubble(false);
      if (!bridge) {
        announce(t("companion.build.previewFailed"));
        return;
      }
      const projects = await bridge.listProjects();
      const found = matchProject(query, projects, getProject()?.root ?? null);
      if (!found) {
        announce(t("companion.preview.notFound"));
        dispatch({ type: "failed", now: Date.now() });
        return;
      }
      const name = projectDisplayName(found.root);
      const url = await bridge.showPreview(found.root, name);
      if (!url) {
        announce(t("companion.build.previewFailed"));
        dispatch({ type: "failed", now: Date.now() });
        return;
      }
      setProject(found.root, name);
      announce(t("companion.preview.showing", { name }));
      dispatch({ type: "succeeded", now: Date.now() });
    },
    [announce, bridge, dispatch, getProject, openBubble, setProject, t],
  );
  const showProjectPreviewRef = useRef(showProjectPreview);
  showProjectPreviewRef.current = showProjectPreview;

  // The preview window's button arrives through a subscription set up once.
  const openProjectInMarvenRef = useRef(openProjectInMarven);
  openProjectInMarvenRef.current = openProjectInMarven;

  /** A new question takes the place of the last answer, or of a build result that was showing. */
  const ask = (...question: Parameters<typeof send>) => {
    setDraft("");
    setNotice(null);
    if (showBuildRef.current) buildClear();
    void send(...question);
  };

  // What he waits for: the model, or a yes to his build's question or the Agent's.
  const approvalSinceRef = useRef({ id: "", at: 0 });
  const approvalId = build?.approval?.callId ?? "";
  if (approvalSinceRef.current.id !== approvalId) approvalSinceRef.current = { id: approvalId, at: Date.now() };
  const [misheard, heardWrong] = useMisheard(approvalId);
  /** True when `text` was an answer to that. */
  const answered = (text: string, saidAt = Date.now()): boolean => {
    const approval = build?.approval;
    const allowed = approval ? approvalAnswer(text, true) : null;
    // Said before he asked, it was for something else.
    if (approval && allowed !== null && saidAt >= approvalSinceRef.current.at) {
      if (allowed && !approval.whole) setNotice(t("companion.build.readFirst"));
      else void buildAnswer(allowed);
      setDraft("");
      return true;
    }
    // The Agent's question is in Marven's window or the pill, so a plain yes isn't enough here.
    const clear = agentWaiting ? approvalAnswer(text, false) : null;
    if (clear !== null && saidAt >= waitingSinceRef.current.at) return answerAgent(clear);
    // Too early for either, a yes or a no still isn't a request.
    if ((approval && allowed !== null) || clear !== null) {
      setDraft("");
      return true;
    }
    if (modelQuestion.isOpen()) {
      if (modelQuestion.heard(text)) {
        setDraft("");
        return true;
      }
      modelQuestion.drop();
    }
    return !!agentWaiting && approvalAnswer(text, true) === false && answerAgent(false);
  };
  const waitingSinceRef = useRef({ id: "", at: 0 });
  if (waitingSinceRef.current.id !== (agentWaiting?.id ?? "")) waitingSinceRef.current = { id: agentWaiting?.id ?? "", at: Date.now() };
  function answerAgent(accept: boolean): true {
    if (accept && !agentWaiting!.whole) setNotice(t("voiceRequests.agentAsksLong"));
    else bridge?.answerAgent(agentWaiting!.id, accept);
    setDraft("");
    return true;
  }

  // Only a box that voice opened closes again when nothing was heard.
  const openForVoice = () => openBubble(false, openedByVoiceRef.current || !bubbleOpenRef.current);

  const {
    voiceState,
    voiceError,
    wakeEnabled,
    micDenied,
    toggleWakeWord,
    startManualListen,
    pauseVoiceCapture,
    resumeWakeWord,
    holdWakeWord,
  } = useVoice(
    (text, saidAt) => {
      openForVoice();
      if (!answered(text, saidAt)) ask(text);
    },
    () => {
      stopSpeaking();
      interrupted();
      openForVoice();
    },
    // Empty updates just mean "capture ended"; keep the last text out of the draft entirely.
    (text) => text && setInterim(text),
    // In the order that `answered` takes them.
    (saidAt) => askedTogether(
      approvalId && saidAt >= approvalSinceRef.current.at ? approvalAsked(approvalId, heardWrong) : null,
      agentWaiting && saidAt >= waitingSinceRef.current.at ? approvalAsked(agentWaiting.id, (text) => {
        if (couldBeAnswer(text)) bridge?.misheardForAgent?.(agentWaiting.id, couldBeAnswer(text));
      }) : null,
      modelQuestion.asked(saidAt),
    ),
  );
  voiceRef.current = { pause: pauseVoiceCapture, resume: resumeWakeWord };
  // Marven's window tests the microphone. Afterwards it may be allowed again.
  const holdMicRef = useRef((_on: boolean) => {});
  holdMicRef.current = (on) => {
    holdWakeWord(on);
    if (!on && micDenied && settings.wakeWord) toggleWakeWord();
  };
  // useVoice recreates startManualListen every render; keep the latest in a ref
  // so the IPC subscriptions below aren't torn down and rebuilt each render.
  const startListenRef = useRef(startManualListen);
  startListenRef.current = startManualListen;

  // "Listen for Hey Marven" setting drives this window's wake listener.
  useEffect(() => {
    // After the mic was refused, don't keep asking for it on every render;
    // the user turns the wake word on again once they've allowed it.
    if (micDenied && settings.wakeWord) return;
    if (settings.wakeWord !== wakeEnabled) toggleWakeWord();
    // toggleWakeWord is recreated every render; only the two flags matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.wakeWord, wakeEnabled, micDenied]);

  // ── Wiring to the main process ─────────────────────────────────────────────
  useEffect(() => {
    if (!bridge) return;
    void bridge.getSettings().then((s) => s && setSettings(s));
    // Seed the strip and position now, rather than waiting for the first move.
    const place = (p: CompanionPosition) => {
      stripRef.current = p.strip;
      xRef.current = p.x;
      setFacing(p.facing);
      if (p.boxSpace !== undefined) setBoxSpace(p.boxSpace);
    };
    void bridge.getPosition().then((p) => p && place(p));
    void bridge.getAgentWaiting().then(setAgentWaiting);
    void bridge.getHoldMic().then((on) => on && holdMicRef.current(true));
    const offs = [
      bridge.onSettings(setSettings),
      bridge.onAgentWaiting(setAgentWaiting),
      bridge.onPosition((p) => {
        place(p);
        if (p.arrived) dispatch({ type: "arrived", now: Date.now(), rand: Math.random, activity: settingsRef.current.activity });
        if (p.dropped) dispatch({ type: "drop", now: Date.now(), inDock: p.inDock, falling: p.falling });
      }),
      bridge.onOpenInput(() => openBubble(true)),
      bridge.onPreviewOpenInMarven((root) => void openProjectInMarvenRef.current(root)),
      bridge.onHoldMic((on) => holdMicRef.current(on)),
      bridge.onListen(() => {
        openBubble(false, true);
        startListenRef.current();
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [bridge, dispatch, openBubble]);

  useEffect(() => {
    document.documentElement.style.background = "transparent";
    document.body.style.background = "transparent";
  }, []);

  // Idle clock
  useEffect(() => {
    const timer = setInterval(() => {
      const s = settingsRef.current;
      dispatch({
        type: "tick",
        now: Date.now(),
        rand: Math.random,
        strip: stripRef.current,
        activity: s.activity,
        x: xRef.current,
        restAfterMs: Math.min(REST_AFTER_MS, (s.sleepMinutes * 60_000) / 2),
        sleepAfterMs: s.sleepMinutes * 60_000,
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [dispatch]);

  const pointer = useCompanionPointer({
    bridge,
    dispatch,
    shapeWindow,
    onClick: () => (bubbleOpenRef.current ? closeBubble() : openBubble(true)),
    onDoubleClick: () => {
      if (bubbleOpenRef.current) closeBubble();
      dispatch({ type: "return-home", now: Date.now() });
    },
  });

  // Show a voice problem once per bubble opening.
  useEffect(() => {
    if (!bubbleOpen || !voiceError || noticeShownRef.current) return;
    noticeShownRef.current = true;
    setNotice(voiceNotice(voiceError, t as unknown as (key: string, opts?: Record<string, unknown>) => string));
    // t changes with the language; the notice is shown once per opening either way.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bubbleOpen, voiceError]);

  // A bubble opened by voice that heard nothing shouldn't linger.
  useEffect(() => {
    if (!bubbleOpen || !openedByVoiceRef.current) return;
    if (voiceState !== "idle" || draft || reply || busy || build || modelQuestion.question || timers.ended.length) return;
    const timer = setTimeout(closeBubble, VOICE_IDLE_CLOSE_MS);
    return () => clearTimeout(timer);
  }, [bubbleOpen, voiceState, draft, reply, busy, build, modelQuestion.question, timers.ended.length, closeBubble]);

  // Opening the bubble mid-build (or an approval just answered) puts him back to
  // painting rather than listening.
  useEffect(() => {
    if (buildWorking) dispatch({ type: "building", now: Date.now() });
  }, [bubbleOpen, buildWorking, dispatch]);

  // Escape closes the bubble from anywhere in it (cards and results have no text input).
  useEffect(() => {
    if (!bubbleOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeBubble();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [bubbleOpen, closeBubble]);

  // Asked aloud too, when he speaks his answers.
  const modelAsked = modelQuestion.question?.choices ? modelQuestion.question.id : "";
  useEffect(() => {
    if (!modelAsked) return;
    if (!bubbleOpenRef.current) openBubble(false);
    say(t("notch.choose"));
    // Once for each question.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelAsked]);

  const buildHandlers = {
    onStop: () => {
      buildStop();
      // Leave the thinking pose: a small shrug, then back to standing.
      dispatch({ type: "failed", now: Date.now() });
    },
    onAnswer: (accept: boolean) => void buildAnswer(accept),
    onShowPreview: () => {
      if (!build?.root || !bridge) return;
      void bridge.showPreview(build.root, build.name).then(
        (url) => !url && setNotice(t("companion.build.previewFailed")),
        () => setNotice(t("companion.build.previewFailed")),
      );
    },
    onOpenInMarven: () => {
      if (build?.root) void openProjectInMarven(build.root, build.request);
    },
    onOpenSettings: (page: CompanionSettingsPage) => {
      bridge?.openSettings(page);
      closeBubble();
    },
  };

  const openSettings = (page?: CompanionSettingsPage) => {
    bridge?.openSettings(page);
    closeBubble();
  };
  const openThread = async (mode: "agent" | "chat") => {
    const result = await bridge?.openInMarven(thread(), mode);
    if (result?.ok) closeBubble();
    else setNotice(t("companion.box.openFailed"));
  };
  const answerHandlers = {
    onAction: (action: Exclude<BubbleAction, null>) => {
      if (action === "open-in-agent") void openThread("agent");
      else if (action === "open-settings") openSettings(reply?.settingsPage);
      else void retry();
    },
    onReadAloud: () => (speaking ? stopReading() : readAloud(reply?.text ?? "")),
    onOpenInChat: () => void openThread("chat"),
  };
  const idleHandlers = {
    onReviewAgent: () => {
      bridge?.reviewAgent();
      closeBubble();
    },
    onExplainCopied: () => ask("read clipboard", { shownAs: t("companion.box.explainCopied") }),
    onStartTimer: (ms: number) => timers.start(ms),
    onCancelTimer: timers.remove,
    onPreview: () => void showProjectPreview(""),
  };

  return (
    <main ref={rootRef} className="flex h-screen w-screen select-none flex-col items-center justify-end overflow-hidden">
      <style>{`html,body{background:transparent!important;overflow:hidden}`}</style>
      {bubbleOpen && (
        <div ref={bubbleBoxRef} className="mb-3">
          <SpeechBubble
            maxHeight={Math.min(BOX_MAX_HEIGHT, boxSpace - BOX_MARGIN)}
            question={question}
            reply={reply}
            busy={busy}
            speaking={speaking}
            answerHandlers={answerHandlers}
            listening={voiceState === "command-listening"}
            onTalk={startManualListen}
            notice={notice}
            draft={draft}
            interim={interim}
            inputRef={inputRef}
            onDraftChange={setDraft}
            onSubmit={() => {
              if (modelQuestion.isOpen() && answered(draft)) return;
              ask(draft);
            }}
            modelQuestion={modelQuestion}
            canSay={wakeEnabled}
            misheard={misheard}
            onStop={() => {
              stopAnswer();
              modelQuestion.cancel();
              dispatch({ type: "bubble-open", now: Date.now() });
            }}
            onClose={closeBubble}
            onOpenSettings={() => openSettings("mini-me")}
            onEngage={() => {
              openedByVoiceRef.current = false;
              focusInput();
            }}
            build={build}
            showBuild={showBuild}
            onShowBuild={dismiss}
            buildHandlers={buildHandlers}
            agentWaiting={agentWaiting}
            timers={timers}
            onTimerDone={putTimerAway}
            onTimerMore={(timer) => {
              timers.start(MORE_TIME_MS, timer.name);
              putTimerAway(timer);
            }}
            canPreview={canPreview}
            idleHandlers={idleHandlers}
          />
        </div>
      )}
      <div
        data-hit
        className="cursor-grab active:cursor-grabbing"
        {...pointer}
      >
        <CompanionSprite
          look={look}
          anim={behaviour.anim}
          facing={facing}
          scale={settings.scale}
          onOneshotDone={() => dispatch({ type: "oneshot-done", now: Date.now() })}
        />
      </div>
    </main>
  );
}
