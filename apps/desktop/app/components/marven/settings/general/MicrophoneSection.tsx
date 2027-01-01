"use client";

import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { findMicrophone, getMicrophone, listMicrophones, onMicrophonesChanged, setMicrophone, type MicProblem, type Microphone } from "@/lib/voice/microphone";
import { meterShare, MicTestContext } from "@/lib/voice/micTest";
import { onSpeechModelDownload } from "@/lib/localStt";
import { heardAsWakeWord } from "@/lib/voice/wakeWords";
import { useT } from "@/lib/i18n";
import { Dropdown } from "../../Dropdown";
import { Icon } from "../../Icons";
import { Group, Row, Switch } from "../primitives";
import { noteClass, quietButton, raisedButton, rowsClass } from "../styles";

/** Nobody spoke for this long: say what may be wrong. */
const QUIET_MS = 8000;
/** A test that is left running ends by itself; while words are being worked out, later. */
const TEST_MAX_MS = 60_000;
const WORKING_MAX_MS = 15 * 60_000;
/** Below this there isn't even noise: a muted or blocked microphone. */
const SILENCE = 0.0003;

type Problem = MicProblem | "silent";
type TestState =
  | { at: "off" | "opening" | "waiting" | "hearing" | "working" | "short" | "quiet" | "passed" | "interrupted" | "ended" }
  | { at: "other"; text: string }
  | { at: "taught"; word: string }
  | { at: "downloading"; done: number; total: number }
  | { at: "failed"; message: string }
  | { at: "problem"; problem: Problem; message: string };

interface SystemMicrophone {
  access(): Promise<string>;
  openSettings(page: "privacy" | "sound"): Promise<void>;
}
interface CompanionStatus { visible?: boolean; wakeWord?: boolean }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const electron = () => (typeof window === "undefined" ? null : (window as any).marvenElectron) ?? null;

const SYSTEM = "system";

/** The connected microphones and the chosen one, kept up to date. */
function useMicrophones() {
  const [{ list, systemName }, setFound] = useState<{ list: Microphone[]; systemName: string }>({ list: [], systemName: "" });
  const [chosen, setChosen] = useState<Microphone | null>(null);
  const [ready, setReady] = useState(false);
  const refresh = useCallback(() => {
    setChosen(getMicrophone());
    void listMicrophones().then((found) => { setFound(found); setReady(true); }, () => {});
  }, []);
  useEffect(() => {
    refresh();
    return onMicrophonesChanged(refresh);
  }, [refresh]);
  return { list, systemName, chosen, ready, refresh };
}

/** Mini Me is on screen and has the wake word. */
function useMiniMeListens() {
  const [listens, setListens] = useState(false);
  useEffect(() => {
    const e = electron();
    const set = (s: CompanionStatus) => setListens(!!s?.visible && !!s?.wakeWord);
    void e?.companionStatus?.().then(set, () => {});
    return e?.onCompanionVisibility?.(set);
  }, []);
  return listens;
}

/** `onTeach`: adds a wake word, for one that comes out as another word with the user's voice. */
export function MicrophoneSection({ onTeach }: { onTeach?: (word: string) => void }) {
  const { t: tr } = useT();
  const mic = useContext(MicTestContext);
  const { list, systemName, chosen, ready, refresh } = useMicrophones();
  const miniMeListens = useMiniMeListens();
  const connected = findMicrophone(chosen, list);
  const missing = !!chosen && ready && !connected;

  const [state, setState] = useState<TestState>({ at: "off" });
  const [running, setRunning] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);
  const micRef = useRef(mic);
  micRef.current = mic;
  const timerRef = useRef(0);
  const runningRef = useRef(false);

  const end = useCallback((next: TestState | null) => {
    window.clearTimeout(timerRef.current);
    runningRef.current = false;
    setRunning(false);
    if (next) setState(next);
  }, []);
  // Leaving the page or closing Settings ends the test.
  useEffect(() => () => {
    if (runningRef.current) micRef.current?.stop();
    window.clearTimeout(timerRef.current);
    runningRef.current = false;
  }, []);

  /** Windows and macOS may block it while opening it seems to work, or say so in other words. */
  async function isBlocked() {
    const access = await (electron()?.microphone as SystemMicrophone | undefined)?.access().catch(() => "");
    return access === "denied" || access === "restricted";
  }

  function start() {
    if (!mic) return;
    end(null);
    runningRef.current = true;
    setRunning(true);
    setState({ at: "opening" });
    let loudest = 0;
    let lastVoice = Date.now();
    let opened = false;
    const stop = (next: TestState) => { mic.stop(); end(next); };
    const show = (next: TestState) => { if (runningRef.current) setState(next); };
    // Working out the words takes as long as it takes: the first time, a model is downloaded for it.
    let working = false;
    const began = Date.now();
    const limit = () => {
      timerRef.current = window.setTimeout(
        () => (working && Date.now() - began < WORKING_MAX_MS ? limit() : stop({ at: "ended" })), TEST_MAX_MS);
    };
    limit();

    mic.start((event) => {
      if (!runningRef.current) return;
      switch (event.type) {
        case "level": {
          if (!opened) {
            opened = true;
            lastVoice = Date.now();
            show({ at: "waiting" });
            refresh(); // the names are known once the microphone may be used
          }
          loudest = Math.max(loudest, event.level);
          if (barRef.current) barRef.current.style.transform = `scaleX(${meterShare(event.level)})`;
          if (event.voiced) {
            lastVoice = Date.now();
            if (!working) setState((s) => (s.at === "hearing" ? s : { at: "hearing" }));
          } else if (!working && Date.now() - lastVoice > QUIET_MS) {
            lastVoice = Infinity; // once, until there is a voice again
            if (loudest > SILENCE) return show({ at: "quiet" });
            void isBlocked().then((blocked) =>
              show({ at: "problem", problem: blocked ? "denied" : "silent", message: "" }));
          }
          return;
        }
        case "working":
          working = true;
          return show({ at: "working" });
        case "short":
          if (!working) show({ at: "short" });
          return;
        case "moved":
          working = false;
          lastVoice = Date.now();
          loudest = 0;
          return show({ at: "waiting" });
        case "failed": return stop({ at: "failed", message: event.message });
        case "heard":
          working = false;
          if (event.wake) return stop({ at: "passed" });
          lastVoice = Date.now();
          return show(event.text.trim() ? { at: "other", text: event.text.trim() } : { at: "short" });
        case "stopped": return end({ at: "interrupted" });
        case "problem": {
          end({ at: "problem", problem: event.problem, message: event.message });
          if (event.problem === "denied") return;
          void isBlocked().then((blocked) => {
            if (blocked && !runningRef.current) setState({ at: "problem", problem: "denied", message: "" });
          });
        }
      }
    });
  }

  useEffect(() => {
    if (!running) return;
    return onSpeechModelDownload((mb) =>
      setState((s) => (s.at === "working" || s.at === "downloading" ? { at: mb.done < mb.total ? "downloading" : "working", ...mb } as TestState : s)));
  }, [running]);

  const options = [
    { value: SYSTEM, label: systemName ? tr("settings.mic.systemNamed", { name: systemName }) : tr("settings.mic.system") },
    ...list.map((m, i) => ({ value: m.id, label: m.label || tr("settings.mic.unnamed", { n: i + 1 }), title: m.label })),
    ...(missing && chosen ? [{ value: chosen.id, label: tr("settings.mic.notConnected", { name: chosen.label || tr("settings.mic.title") }) }] : []),
  ];

  const settingsPage = state.at === "quiet" ? "sound" : state.at !== "problem" ? null
    : state.problem === "denied" ? "privacy" : state.problem === "silent" || state.problem === "missing" ? "sound" : null;
  const canOpenSettings = !!settingsPage && ["darwin", "win32"].includes(electron()?.platform) && !!electron()?.microphone;

  function message(): string {
    switch (state.at) {
      case "other": return tr("settings.mic.other", { text: state.text });
      case "taught": return tr("settings.mic.taught", { word: state.word });
      case "failed": return tr("settings.mic.failed", { message: state.message });
      case "problem":
        return state.problem === "other"
          ? tr("settings.mic.problemOther", { message: state.message })
          : tr(`settings.mic.problem_${state.problem}`);
      case "off": return "";
      default: return tr(`settings.mic.${state.at}`);
    }
  }
  const teach = onTeach && state.at === "other" ? heardAsWakeWord(state.text) : null;
  const bad = state.at === "problem" || state.at === "failed";

  return (
    <Group title={tr("settings.mic.title")} hint={tr("settings.mic.hint")}>
      <div className={rowsClass}>
        <Row
          id="microphone-label"
          label={tr("settings.mic.choose")}
          hint={missing ? tr("settings.mic.missingHint") : undefined}
        >
          <Dropdown
            aria-labelledby="microphone-label"
            value={chosen ? connected?.id ?? chosen.id : SYSTEM}
            onChange={(id) => setMicrophone(list.find((m) => m.id === id) ?? null)}
            options={options}
            className="w-72"
          />
        </Row>
        {mic && (
          <div>
            <Row label={tr("settings.mic.test")} hint={tr("settings.mic.testHint")}>
              <button
                type="button"
                className={quietButton}
                onClick={() => { if (!running) return start(); mic.stop(); end({ at: "off" }); }}
              >
                <Icon name={running ? "stop" : "microphone"} className="h-3.5 w-3.5" />
                {tr(running ? "settings.mic.stop" : state.at === "off" ? "settings.mic.start" : "settings.mic.again")}
              </button>
            </Row>
            <div className={state.at === "off" ? "" : `mt-3 ${noteClass}`}>
              {running && (
                <div aria-hidden className="mb-2.5 h-1.5 overflow-hidden rounded-full bg-[var(--m-surface-3)]">
                  <div ref={barRef} className="h-full origin-left rounded-full bg-[var(--m-accent)] transition-transform duration-75 rtl:origin-right" style={{ transform: "scaleX(0)" }} />
                </div>
              )}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <p role="status" className="flex min-w-0 flex-1 basis-[200px] items-start gap-2 text-[var(--m-text)]">
                  {(state.at === "passed" || state.at === "taught") && <Icon name="check-circle" className="mt-0.5 shrink-0 text-[var(--m-success)]" />}
                  {bad && <Icon name="warning-circle" className="mt-0.5 shrink-0 text-[var(--m-danger)]" />}
                  <span className="min-w-0 break-words">{message()}</span>
                </p>
                {/* Not in the status: it would be read out with every megabyte. */}
                {state.at === "downloading" && (
                  <span aria-hidden className="tabular-nums">{tr("settings.mic.downloaded", { done: state.done, total: state.total })}</span>
                )}
                {teach && (
                  <button type="button" className={raisedButton} onClick={() => { onTeach?.(teach); mic?.stop(); end({ at: "taught", word: teach }); }}>
                    {tr("settings.mic.teach", { word: teach })}
                  </button>
                )}
                {canOpenSettings && settingsPage && (
                  <button
                    type="button"
                    className={raisedButton}
                    onClick={() => void (electron().microphone as SystemMicrophone).openSettings(settingsPage).catch(() => {})}
                  >
                    {tr(settingsPage === "privacy" ? "settings.mic.openPrivacy" : "settings.mic.openSound")}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
        {mic && (
          <Row
            id="wake-word-label"
            label={tr("settings.mic.wake")}
            hint={tr(miniMeListens ? "settings.mic.wakeMiniMe" : mic.listening ? "settings.mic.wakeOn" : mic.wakeEnabled ? "settings.mic.wakeWaiting" : "settings.mic.wakeOff")}
          >
            <Switch
              labelledBy="wake-word-label"
              checked={mic.wakeEnabled || miniMeListens}
              disabled={miniMeListens}
              onChange={() => mic.toggleWakeWord()}
            />
          </Row>
        )}
      </div>
    </Group>
  );
}
