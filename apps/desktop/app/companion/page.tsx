"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CompanionSprite } from "./CompanionSprite";
import { SpeechBubble } from "./SpeechBubble";
import { useCompanionPointer } from "./useCompanionPointer";
import { useCompanionHitRects } from "./useCompanionHitRects";
import { useCompanionBrain, type BrainEvent, type BubbleAction } from "@/hooks/useCompanionBrain";
import { isBuildActive, useCompanionBuild, type BuildAttention } from "@/hooks/useCompanionBuild";
import { useVoice } from "@/hooks/useVoice";
import { stopSpeaking } from "@/lib/speak";
import { initialState, reduce, type BehaviourEvent, type BehaviourState, type Strip } from "@/lib/companion/behaviour";
import { useT } from "@/lib/i18n";
import { voiceNotice } from "@/lib/companion/voiceNotice";
import { DEFAULT_LOOK, parseLook } from "@/lib/companion/look";
import { projectNameFor } from "@/lib/companion/brain";
import { loadThread, matchProject, projectDisplayName } from "@/lib/companion/project";
import { DEFAULT_COMPANION_SETTINGS, getCompanionBridge, getCompanionPlatform, type CompanionSettings, type CompanionSettingsPage } from "@/lib/companion/bridge";

const AUTO_CLOSE_MS = 8000;
/** A finished build's result stays up longer: it has buttons worth reaching for. */
const BUILD_RESULT_CLOSE_MS = 45_000;
/** Writes close together reload the preview once. */
const PREVIEW_RELOAD_MS = 300;
/** Left alone this long, Mini Me sits down and stays seated. */
const REST_AFTER_MS = 120_000;
/** A voice-opened bubble that heard nothing closes itself after this. */
const VOICE_IDLE_CLOSE_MS = 4000;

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
  // The preview panel docks beside the bubble (main needs its rect as it
  // changes size) and closes when the bubble closes. While the preview is
  // open the bubble doesn't fade by itself.
  const bubbleBoxRef = useRef<HTMLDivElement>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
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

  // ── Brain and voice ────────────────────────────────────────────────────────
  const voiceRef = useRef<{ pause: () => void; resume: () => void }>({ pause: () => {}, resume: () => {} });
  // Who is speaking aloud right now: Mini Me's chat reply, a build update, or
  // Marven's main window. The wake listener stays paused while any of them is,
  // so it never hears "Hey Marven" in speech that came from Marven itself.
  const speakingSourcesRef = useRef(new Set<string>());
  const setSpeaking = useCallback((source: string, on: boolean) => {
    const sources = speakingSourcesRef.current;
    const wasQuiet = sources.size === 0;
    if (on) sources.add(source);
    else sources.delete(source);
    if (wasQuiet && sources.size > 0) voiceRef.current.pause();
    else if (!wasQuiet && sources.size === 0) voiceRef.current.resume();
  }, []);
  // Destructured so the callbacks below depend on the hook's stable functions,
  // not on the object it returns (which is new every render).
  const { reply, busy, send, retry, dismiss, history, announce, setProject, getProject, forgetCurrentProject, recordExchange } =
    useCompanionBrain({
      speakReplies: settings.speak,
      personality: settings.personality,
      onEvent: (e: BrainEvent) => dispatch({ type: e, now: Date.now() }),
      onSpeakingChange: (speaking) => setSpeaking("reply", speaking),
      onNotify: () => openBubble(false),
      // No questions: a build or a change starts (or queues) straight away.
      onBuild: (request, name) => buildSubmit({ kind: "build", request, name }),
      onEdit: (request) => buildSubmit({ kind: "edit", request }),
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
          buildSubmit({ kind: "build", request: previous.request, name: projectNameFor(previous.request) });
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
    onSpeakingChange: (speaking) => setSpeaking("build", speaking),
    onAttention: (reason: BuildAttention) => {
      // Bring the bubble up without stealing focus, then react.
      if (!bubbleOpenRef.current) openBubble(false);
      // A result replaces a chat reply that's already finished (one still
      // streaming keeps the bubble; the result waits for the next opening).
      if (reason !== "approval" && replyRef.current?.done && !busyRef.current) dismiss();
      const now = Date.now();
      if (reason === "done") dispatch({ type: "succeeded", now });
      else if (reason === "failed" || reason === "blocked") dispatch({ type: "failed", now });
      else dispatch({ type: "talking", now });
    },
    getProject,
    // The folder is Mini Me's current project: a follow-up change edits it.
    onFolderReady: (root, name) => setProject(root, name),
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
  const buildFinished = showBuild && !isBuildActive(build);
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
      if (focus) focusInput();
    },
    [dispatch, focusInput],
  );

  const closeBubble = useCallback(() => {
    setBubbleOpen(false);
    setDraft("");
    setNotice(null);
    openedByVoiceRef.current = false;
    dismiss();
    // Forget a build result once it has been seen; a running build carries on.
    if (showBuildRef.current) buildClear();
    bridge?.setFocusable(false);
    dispatch({ type: "bubble-close", now: Date.now() });
  }, [dismiss, buildClear, bridge, dispatch]);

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
      setPreviewOpen(true);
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

  const {
    voiceState,
    voiceError,
    wakeEnabled,
    micDenied,
    toggleWakeWord,
    startManualListen,
    pauseVoiceCapture,
    resumeWakeWord,
  } = useVoice(
    (text) => {
      openBubble(false, true);
      setDraft("");
      void send(text);
    },
    () => {
      stopSpeaking();
      openBubble(false, true);
    },
    // Empty updates just mean "capture ended"; keep the last text out of the draft entirely.
    (text) => text && setInterim(text),
  );
  voiceRef.current = { pause: pauseVoiceCapture, resume: resumeWakeWord };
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
    void bridge.getPosition().then((p) => {
      if (!p) return;
      stripRef.current = p.strip;
      xRef.current = p.x;
      setFacing(p.facing);
    });
    const offs = [
      bridge.onSettings(setSettings),
      bridge.onPosition((p) => {
        stripRef.current = p.strip;
        xRef.current = p.x;
        setFacing(p.facing);
        if (p.arrived) dispatch({ type: "arrived", now: Date.now(), rand: Math.random, activity: settingsRef.current.activity });
        if (p.dropped) dispatch({ type: "drop", now: Date.now(), inDock: p.inDock, falling: p.falling });
      }),
      bridge.onOpenInput(() => openBubble(true)),
      bridge.onPreviewOpenInMarven((root) => void openProjectInMarvenRef.current(root)),
      bridge.onPreviewClosed(() => setPreviewOpen(false)),
      ...(bridge.onOtherSpeaking ? [bridge.onOtherSpeaking((speaking) => setSpeaking("main", speaking))] : []),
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

  const { hovered, handlers } = useCompanionPointer({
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
    if (voiceState !== "idle" || draft || reply || busy || build) return;
    const timer = setTimeout(closeBubble, VOICE_IDLE_CLOSE_MS);
    return () => clearTimeout(timer);
  }, [bubbleOpen, voiceState, draft, reply, busy, build, closeBubble]);

  // Fade the bubble after a finished reply unless the user is engaged with it.
  useEffect(() => {
    // A build that's asking something waits for the user rather than fading
    // away, and so does the bubble while its preview is open.
    if (!bubbleOpen || !reply?.done || buildNeedsUser || previewOpen || hovered || draft) return;
    const timer = setTimeout(closeBubble, AUTO_CLOSE_MS);
    return () => clearTimeout(timer);
  }, [bubbleOpen, reply, buildNeedsUser, previewOpen, hovered, draft, closeBubble]);

  // A build's result fades too, just later.
  useEffect(() => {
    if (!bubbleOpen || !buildFinished || previewOpen || hovered || draft) return;
    const timer = setTimeout(closeBubble, BUILD_RESULT_CLOSE_MS);
    return () => clearTimeout(timer);
  }, [bubbleOpen, buildFinished, previewOpen, hovered, draft, closeBubble]);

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

  const buildHandlers = {
    onStop: () => {
      buildStop();
      // Leave the thinking pose: a small shrug, then back to standing.
      dispatch({ type: "failed", now: Date.now() });
    },
    onClose: closeBubble,
    onAnswer: (accept: boolean) => void buildAnswer(accept),
    onShowPreview: () => {
      if (!build?.root || !bridge) return;
      void bridge.showPreview(build.root, build.name).then(
        (url) => (url ? setPreviewOpen(true) : setNotice(t("companion.build.previewFailed"))),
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

  const onAction = (action: Exclude<BubbleAction, null>) => {
    if (action === "retry") void retry();
    else if (action === "open-in-marven" || action === "open-in-agent") {
      void bridge?.openInMarven(history(), action === "open-in-agent" ? "agent" : "chat");
      closeBubble();
    } else {
      bridge?.openSettings(reply?.settingsPage);
      closeBubble();
    }
  };

  return (
    <main ref={rootRef} className="flex h-screen w-screen select-none flex-col items-center justify-end overflow-hidden">
      <style>{`html,body{background:transparent!important;overflow:hidden}`}</style>
      {bubbleOpen && (
        <div ref={bubbleBoxRef} className="mb-3">
          <SpeechBubble
            reply={reply}
            busy={busy}
            listening={voiceState === "command-listening"}
            notice={notice}
            draft={draft}
            interim={interim}
            inputRef={inputRef}
            onDraftChange={setDraft}
            onSubmit={() => {
              const text = draft;
              setDraft("");
              void send(text);
            }}
            onClose={closeBubble}
            onEngage={() => {
              openedByVoiceRef.current = false;
              focusInput();
            }}
            onAction={onAction}
            build={showBuild ? build : null}
            buildHandlers={buildHandlers}
          />
        </div>
      )}
      <div
        data-hit
        className="cursor-grab active:cursor-grabbing"
        {...handlers}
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
