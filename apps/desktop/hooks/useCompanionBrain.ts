"use client";

// Runs one Mini Me request end to end: timer, clipboard, Agent hand-off, or a
// /api/chat call (which also executes system commands server-side), streaming
// the reply into the bubble and optionally speaking it.

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatRequest } from "@/types";
import { parseChatStream } from "@/lib/chatStream";
import { ChatStreamInterruptedError, chatErrorMessage, providerErrorMessage, readChatReply } from "@/lib/chatErrors";
import { getSystemPrompt } from "@/lib/systemPrompt";
import { currentPick, type ModelPick } from "@/lib/usableModels";
import { loadMemories, loadProfile } from "@/lib/userProfile";
import { buildSystemPrompt } from "@/lib/chatPrompt";
import { clipboardPrompt } from "@/lib/chatIntents";
import { speak, stopSpeaking } from "@/lib/speak";
import { useT } from "@/lib/i18n";
import { getCompanionBridge, type CompanionSettingsPage } from "@/lib/companion/bridge";
import {
  appendHistory,
  buildCompanionPrompt,
  projectNameFor,
  looksLikeBuildMarkerPrefix,
  resolveChatReply,
  stripBuildMarker,
  type Personality,
  loadHistory,
  routeInput,
  saveHistory,
  type CompanionMessage,
} from "@/lib/companion/brain";
import { CHATS_KEY, chatMessageId, newChatId, saveChat, type ChatMessage } from "@/lib/companion/handover";
import { forgetProject, isRecentProject, loadProject, saveProject, type CompanionProject } from "@/lib/companion/project";

export type BrainEvent = "thinking" | "talking" | "succeeded" | "failed";
/** "open-in-agent" hands the request to Marven's Agent. */
export type BubbleAction = "retry" | "open-in-agent" | "open-settings" | "retry-or-settings" | null;

export interface BrainReply {
  text: string;
  action: BubbleAction;
  done: boolean;
  /** A finished answer, to copy, hear or open in chat (not an error or a passing line). */
  answer?: boolean;
  /** With "open-settings": the Settings page that fixes the problem (default: AI keys). */
  settingsPage?: CompanionSettingsPage;
}

/** The last build or change Mini Me started, which a correction ("no, make a new one") is about. */
export interface LastJob {
  request: string;
  kind: "build" | "edit";
}

interface Options {
  speakReplies: boolean;
  personality?: Personality;
  onEvent: (event: BrainEvent) => void;
  onSpeakingChange?: (speaking: boolean) => void;
  /** Start a timer asked for with `request`. */
  onTimer?: (ms: number, request: string) => void;
  /** Build `request` as a new project named `name`. */
  onBuild?: (request: string, name: string) => void;
  /** Make `request` as a change to the current project. */
  onEdit?: (request: string) => void;
  /** "No, make a new one" / "no, just tell me" / "stop", about `previous` (the last job started), if any. */
  onCorrection?: (kind: "new-instead" | "chat-instead" | "stop", previous: LastJob | null) => void;
  /** The model to answer `request` with: one the user picked, null for the one in use. */
  chooseModel?: (request: string) => Promise<ModelPick | null | "cancelled">;
  /** A build or change is running (so "stop" means it, even after other chat). */
  isJobRunning?: () => boolean;
  /** Show a project in the preview panel: the one `query` names, else the current one. */
  onPreview?: (query: string) => void;
}

/** The clipboard's text via Marven's main process (the page has no clipboard permission), or "" when unreadable. */
async function readClipboardText(): Promise<string> {
  try {
    const bridge = getCompanionBridge();
    const text = bridge ? await bridge.readClipboard() : await navigator.clipboard.readText();
    return typeof text === "string" ? text : "";
  } catch {
    return "";
  }
}

export async function loadGlobalMemories(): Promise<string[]> {
  try {
    const data = await (await fetch("/api/memory")).json();
    const global = data?.scopes?.global;
    return Array.isArray(global) ? global : [];
  } catch {
    return [];
  }
}

interface SendOptions {
  /** Answer in chat: no build, change or preview. */
  skipBuild?: boolean;
  /** What the box shows as the question, when `raw` is a built-in phrase (the quick jobs). */
  shownAs?: string;
}

export function useCompanionBrain(options: Options) {
  const { t } = useT();
  const tRef = useRef(t);
  tRef.current = t;
  const [reply, setReply] = useState<BrainReply | null>(null);
  const [busy, setBusy] = useState(false);
  /** What the user asked, shown above the answer; null for lines he says by himself. */
  const [question, setQuestion] = useState<string | null>(null);
  /** The questions and answers since the box was last closed: what "Open in chat" hands over. */
  const threadRef = useRef<ChatMessage[]>([]);
  /** That conversation's id and how many messages it has had; `keep` once it belongs in Marven's Chats. */
  const chatRef = useRef<{ id: string; count: number; keep: boolean } | null>(null);
  const historyRef = useRef<CompanionMessage[]>([]);
  const lastInputRef = useRef("");
  const lastOptionsRef = useRef<SendOptions | undefined>(undefined);
  const abortRef = useRef<AbortController | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  /** The project Mini Me built last: changes to it are edits, not new projects. */
  const projectRef = useRef<CompanionProject | null>(null);
  /** The build or change started by the previous message; corrections are about it. */
  const lastJobRef = useRef<LastJob | null>(null);
  const sendRef = useRef<(raw: string, sendOpts?: SendOptions) => Promise<void>>(async () => {});

  useEffect(() => {
    historyRef.current = loadHistory(localStorage);
    // What was said before his chats were kept for Marven: one chat, once (an
    // empty one still says that this was done).
    if (localStorage.getItem(CHATS_KEY) === null) {
      const id = newChatId(0);
      const at = Date.now();
      saveChat(localStorage, { id, messages: historyRef.current.map(({ role, content }, i) => ({ id: chatMessageId(id, i + 1), role, content, at })) });
    }
    projectRef.current = loadProject(localStorage);
  }, []);

  const readAloud = useCallback((text: string) => {
    if (!text) return;
    optionsRef.current.onSpeakingChange?.(true);
    void speak(text, () => optionsRef.current.onSpeakingChange?.(false));
  }, []);

  /** Says it aloud when "speak replies" is on. */
  const say = useCallback((text: string) => {
    if (optionsRef.current.speakReplies) readAloud(text);
  }, [readAloud]);

  const stopReading = useCallback(() => {
    stopSpeaking();
    optionsRef.current.onSpeakingChange?.(false);
  }, []);

  /**
   * Adds an exchange to his memory and to the conversation shown in Marven's
   * Chats. `errand`: something he only did or passed on (a timer, opening an
   * app), which doesn't make a chat by itself.
   */
  const remember = useCallback((asked: string, answer: string, errand = false) => {
    if (!answer.trim()) return;
    const exchange: CompanionMessage[] = [{ role: "user", content: asked }, { role: "assistant", content: answer }];
    historyRef.current = appendHistory(historyRef.current, ...exchange);
    saveHistory(localStorage, historyRef.current);
    const chat = (chatRef.current ??= { id: newChatId(), count: 0, keep: false });
    const at = Date.now();
    threadRef.current = appendHistory(threadRef.current, ...exchange.map((m) => ({ ...m, id: chatMessageId(chat.id, ++chat.count), at })));
    chat.keep ||= !errand;
    if (chat.keep) saveChat(localStorage, { id: chat.id, messages: threadRef.current });
  }, []);

  const send = useCallback(async (raw: string, sendOpts?: SendOptions) => {
    const text = raw.trim();
    if (!text) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    lastInputRef.current = text;
    lastOptionsRef.current = sendOpts;
    const asked = sendOpts?.shownAs ?? text;
    stopReading();
    setQuestion(asked);
    setReply(null);
    setBusy(true);

    const emit = (e: BrainEvent) => optionsRef.current.onEvent(e);
    const show = (t: string, action: BubbleAction, done: boolean) => setReply({ text: t, action, done });
    const succeed = (answer: string, errand = false) => {
      remember(asked, answer, errand);
      setReply({ text: answer, action: null, done: true, answer: true });
      emit("succeeded");
      say(answer);
      setBusy(false);
    };
    const fail = (message: string, action: BubbleAction) => {
      show(message, action, true);
      emit("failed");
      say(message);
      setBusy(false);
    };

    const custom = getSystemPrompt().trim();
    const project = projectRef.current;
    const route = routeInput(text, {
      allowCommands: !custom,
      allowBuild: !sendOpts?.skipBuild,
      project: project && !sendOpts?.skipBuild ? { recent: isRecentProject(project, Date.now()) } : undefined,
      afterRun: !sendOpts?.skipBuild && (lastJobRef.current !== null || !!optionsRef.current.isJobRunning?.()),
    });
    // A build or a change starts straight away; the build card takes the bubble.
    const startJob = (kind: "build" | "edit", name?: string) => {
      lastJobRef.current = { request: text, kind };
      setReply(null);
      setBusy(false);
      emit("thinking");
      if (kind === "build") optionsRef.current.onBuild?.(text, name ?? projectNameFor(text));
      else optionsRef.current.onEdit?.(text);
    };

    if (route.kind === "new-instead" || route.kind === "chat-instead" || route.kind === "stop") {
      const previous = lastJobRef.current;
      lastJobRef.current = null;
      setReply(null);
      setBusy(false);
      optionsRef.current.onCorrection?.(route.kind, previous);
      if (route.kind === "chat-instead" && previous) void sendRef.current(previous.request, { skipBuild: true });
      return;
    }
    // "Show me the preview of …": not a job, and not chat (the model can't open anything).
    const showPreview = (query: string) => {
      lastJobRef.current = null;
      setReply(null);
      setBusy(false);
      optionsRef.current.onPreview?.(query);
    };
    if (route.kind === "preview") {
      showPreview(route.query);
      return;
    }
    if (route.kind === "build") {
      startJob("build", route.name);
      return;
    }
    if (route.kind === "edit" && project) {
      startJob("edit");
      return;
    }
    lastJobRef.current = null;

    try {
      if (route.kind === "timer") {
        optionsRef.current.onTimer?.(route.ms, text);
        succeed(tRef.current("companion.timerSet", { label: route.label }), true);
        return;
      }
      if (route.kind === "agent") {
        const handoff = tRef.current("companion.agentHandoff");
        remember(asked, handoff, true);
        fail(handoff, "open-in-agent");
        return;
      }

      let prompt = text;
      if (route.kind === "clipboard") {
        const clip = await readClipboardText();
        if (controller.signal.aborted) return;
        if (!clip.trim()) {
          fail(tRef.current("companion.clipboardFailed"), null);
          return;
        }
        prompt = clipboardPrompt(route.action, clip);
      }

      // The model may answer a project request with [[BUILD: name]]; only on plain chat that hasn't opted out.
      const markerEnabled = route.kind === "chat" && !sendOpts?.skipBuild;
      // A command (opening an app) is done without a model.
      const pick = route.kind === "command" ? null : (await optionsRef.current.chooseModel?.(asked)) ?? null;
      if (controller.signal.aborted) return;
      if (pick === "cancelled") {
        setQuestion(null);
        setReply(null);
        setBusy(false);
        return;
      }
      emit("thinking");
      show("", null, false);
      const { provider, model } = pick ?? currentPick("chat");
      const globalMemories = await loadGlobalMemories();
      if (controller.signal.aborted) return;
      const base = buildSystemPrompt(loadProfile()?.name ?? null, {
        global: globalMemories,
        project: [],
        conversation: [],
        legacy: loadMemories(),
      }, { actions: !custom && "mini-me" });
      const body: ChatRequest = {
        messages: [...historyRef.current, { role: "user", content: prompt }],
        model,
        provider,
        systemPrompt: buildCompanionPrompt(base, custom, optionsRef.current.personality, {
          allowBuild: markerEnabled,
          project: project ? { name: project.name } : undefined,
        }),
        allowCommands: route.kind === "command",
        commandText: text,
      };
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!(res.headers.get("content-type") ?? "").includes("text/plain")) {
        // JSON: a command result, or a setup error the route caught before streaming (e.g. no API key).
        const data = await readChatReply(res);
        if (data.commandExecuted) succeed(data.reply, true);
        else fail(data.reply, route.kind === "command" ? null : "retry-or-settings");
        return;
      }

      const reader = res.body?.getReader();
      if (!reader) throw new Error("The reply had no body.");
      const decoder = new TextDecoder();
      let rawText = "";
      let talking = false;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          rawText += decoder.decode(value, { stream: true });
          const { text: partial } = parseChatStream(rawText);
          if (markerEnabled && looksLikeBuildMarkerPrefix(partial)) continue;
          if (partial && !talking) {
            talking = true;
            emit("talking");
          }
          show(partial, null, false);
        }
      } catch (readErr) {
        if (controller.signal.aborted) return;
        const { text: partial } = parseChatStream(rawText);
        const shown = markerEnabled && looksLikeBuildMarkerPrefix(partial) ? "" : stripBuildMarker(partial);
        fail(
          shown.trim()
            ? `${shown}\n\n${tRef.current("companion.droppedNote")}`
            : chatErrorMessage(new ChatStreamInterruptedError(readErr)),
          "retry",
        );
        return;
      }
      rawText += decoder.decode();
      const { text: full, error } = parseChatStream(rawText, true);
      if (error) {
        const why = providerErrorMessage(error);
        fail(full ? `${full}\n\n${why}` : why, "retry");
        return;
      }
      const resolved = resolveChatReply(full, markerEnabled, markerEnabled && !!project);
      if (resolved.kind === "edit" && project) {
        startJob("edit");
        return;
      }
      if (resolved.kind === "preview") {
        showPreview(resolved.query);
        return;
      }
      if (resolved.kind === "edit") {
        fail(tRef.current("companion.emptyReply"), "retry");
        return;
      }
      if (resolved.kind === "build") {
        // Same as the phrase route; the marker is never spoken or remembered.
        startJob("build", resolved.name);
        return;
      }
      if (!resolved.text) {
        fail(tRef.current("companion.emptyReply"), "retry");
        return;
      }
      succeed(resolved.text);
    } catch (err) {
      if (controller.signal.aborted) return;
      fail(chatErrorMessage(err), "retry");
    }
  }, [remember, say, stopReading]);
  sendRef.current = send;

  const retry = useCallback(() => send(lastInputRef.current, lastOptionsRef.current), [send]);

  const dismiss = useCallback(() => {
    abortRef.current?.abort();
    stopReading();
    setReply(null);
    setQuestion(null);
    threadRef.current = [];
    chatRef.current = null;
    setBusy(false);
  }, [stopReading]);

  /** The Stop button: end the answer under way, keeping what has arrived. */
  const stop = useCallback(() => {
    abortRef.current?.abort();
    stopReading();
    const partial = reply?.text ?? "";
    if (question) remember(question, partial);
    setReply(partial ? { text: partial, action: null, done: true, answer: true } : null);
    setBusy(false);
  }, [question, remember, reply, stopReading]);

  const thread = useCallback(() => threadRef.current, []);

  const getProject = useCallback(() => projectRef.current, []);

  /** The current project's folder is gone: forget it and its history. */
  const forgetCurrentProject = useCallback(() => {
    const p = projectRef.current;
    projectRef.current = null;
    if (p) forgetProject(localStorage, p.root);
  }, []);

  /** The folder Mini Me just made (or reused) is now its current project. */
  const setProject = useCallback((root: string, name: string) => {
    projectRef.current = { root, name, at: Date.now() };
    saveProject(localStorage, projectRef.current);
  }, []);

  /** Add an exchange that happened outside chat (a finished build or edit) to the history the model sees. */
  const recordExchange = useCallback((user: string, assistant: string) => {
    if (!user.trim() || !assistant.trim()) return;
    historyRef.current = appendHistory(historyRef.current, { role: "user", content: user }, { role: "assistant", content: assistant });
    saveHistory(localStorage, historyRef.current);
  }, []);

  /**
   * Show a line from outside the chat (e.g. how a hand-off went), not recorded
   * in the history. `done: false` keeps it up without buttons while work goes on.
   */
  const announce = useCallback(
    (text: string, opts?: { action?: BubbleAction; settingsPage?: CompanionSettingsPage; done?: boolean; speak?: boolean }) => {
      abortRef.current?.abort();
      setBusy(false);
      setQuestion(null);
      setReply({ text, action: opts?.action ?? null, done: opts?.done ?? true, settingsPage: opts?.settingsPage });
      if (opts?.speak) say(text);
    },
    [say],
  );

  return { reply, question, busy, send, retry, stop, dismiss, thread, announce, say, readAloud, stopReading, setProject, getProject, forgetCurrentProject, recordExchange };
}
