"use client";

// InlineEditPrompt — Cursor-style ⌘K bar. Anchored at the bottom of the editor
// area as a command-bar (pragmatic v1 — see spec). Three states:
//   • input    — user types an instruction
//   • streaming — fetches from /api/agent/inline-edit, accumulates tokens
//   • review   — user can Accept (⏎) or Reject (Esc)
// Esc cancels at any state. Mid-stream Esc aborts the fetch via AbortController.

import { useCallback, useEffect, useRef, useState } from "react";
import type { AIProvider } from "@/types";
import i18n, { useT } from "@/lib/i18n";
import { stripCodeFences } from "@/lib/inlineEdit";
import { parseChatStream } from "@/lib/chatStream";
import { IconButton } from "./IconButton";
import { Icon } from "./Icons";
import { mainButton, raisedButton } from "./settings/styles";

export interface InlineEditPromptProps {
  selection: string;
  language: string;
  provider: AIProvider;
  model: string;
  onAccept: (newText: string) => void;
  onReject: () => void;
  onStream?: (partial: string) => void;
}

type Phase = "input" | "streaming" | "review" | "error";

export function InlineEditPrompt({
  selection,
  language,
  provider,
  model,
  onAccept,
  onReject,
  onStream,
}: InlineEditPromptProps) {
  const { t } = useT();
  const [phase, setPhase] = useState<Phase>("input");
  const [instruction, setInstruction] = useState("");
  const [streamed, setStreamed] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Focus the input on mount.
  useEffect(() => {
    requestAnimationFrame(() => inputRef.current?.focus());
  }, []);

  // Cleanup any in-flight stream on unmount.
  useEffect(() => () => abortRef.current?.abort(), []);

  const cleanedStreamed = stripCodeFences(streamed);

  const submit = useCallback(async () => {
    const text = instruction.trim();
    if (!text) return;
    setPhase("streaming");
    setStreamed("");
    setErrorMsg(null);
    onStream?.("");

    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await fetch("/api/agent/inline-edit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          selection,
          instruction: text,
          language,
          provider,
          model,
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        let detail = "";
        try {
          const j = await res.json();
          detail = j?.error ?? "";
        } catch {
          detail = await res.text().catch(() => "");
        }
        throw new Error(detail || i18n.t("panels.inlineEdit.requestFailed", { status: res.status }));
      }
      if (!res.body) throw new Error(i18n.t("panels.inlineEdit.noResponse"));
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let acc = "";
      // eslint-disable-next-line no-constant-condition
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        acc += dec.decode(value, { stream: true });
        // Drop the trailing usage/error sentinel (lib/chatStream).
        const { text: visible } = parseChatStream(acc);
        setStreamed(visible);
        onStream?.(stripCodeFences(visible));
      }
      const final = parseChatStream(acc + dec.decode(), true);
      if (final.error) {
        throw new Error(`${final.error.provider}${final.error.status ? ` (${final.error.status})` : ""}: ${final.error.message}`);
      }
      setStreamed(final.text);
      onStream?.(stripCodeFences(final.text));
      setPhase("review");
    } catch (err) {
      if ((err as Error).name === "AbortError") {
        // User cancelled mid-stream — close the prompt cleanly.
        onReject();
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : String(err));
      setPhase("error");
    } finally {
      abortRef.current = null;
    }
  }, [instruction, selection, language, provider, model, onStream, onReject]);

  const cancelStream = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  // Global keyboard handler — Esc always closes; in review mode ⏎ accepts.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (phase === "streaming") {
          cancelStream();
        } else {
          onReject();
        }
        return;
      }
      if (phase === "review" && e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        onAccept(cleanedStreamed);
      }
    }
    // Capture so we beat the editor textarea's own listeners.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [phase, cancelStream, onReject, onAccept, cleanedStreamed]);

  return (
    <div
      className="m-2 overflow-hidden rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface-2)] shadow-2xl transition-colors focus-within:border-[var(--m-accent)]"
      data-testid="inline-edit-prompt"
    >
      {/* Header strip — small label and close button */}
      <div className="on-raised flex items-center gap-2 pt-1.5 ps-3.5 pe-1.5">
        <Icon name="pencil-simple" className="h-3.5 w-3.5 text-[var(--m-text-muted)]" />
        <span className="text-ui font-medium text-[var(--m-text)]">
          {t("panels.inlineEdit.title")}
        </span>
        <span className="text-caption text-[var(--m-text-faint)]">{language || t("panels.inlineEdit.auto")}</span>
        <span className="ms-auto truncate text-caption text-[var(--m-text-faint)]">
          {provider}
        </span>
        <IconButton icon="x" label={t("panels.inlineEdit.close")} onClick={onReject} />
      </div>

      {/* Input row */}
      <div className="flex items-center gap-2 p-2">
        <input
          ref={inputRef}
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && phase === "input") {
              e.preventDefault();
              submit();
            }
          }}
          disabled={phase === "streaming" || phase === "review"}
          placeholder={t("panels.inlineEdit.placeholder")}
          spellCheck={false}
          className="h-8 min-w-0 flex-1 bg-transparent px-1.5 text-row text-[var(--m-text)] outline-none placeholder:text-[var(--m-text-faint)] disabled:text-[var(--m-text-muted)]"
        />
        {phase === "input" && (
          <button
            type="button"
            onClick={submit}
            disabled={!instruction.trim()}
            className={mainButton}
          >
            {t("panels.inlineEdit.rewrite")} <span className="text-caption opacity-70">⏎</span>
          </button>
        )}
        {phase === "streaming" && (
          <button
            type="button"
            onClick={cancelStream}
            className={raisedButton}
          >
            {t("common.cancel")} <span className="text-caption opacity-70">Esc</span>
          </button>
        )}
        {phase === "review" && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onReject}
              className={raisedButton}
            >
              {t("approval.reject")} <span className="text-caption opacity-70">Esc</span>
            </button>
            <button
              type="button"
              onClick={() => onAccept(cleanedStreamed)}
              className={mainButton}
            >
              {t("panels.inlineEdit.accept")} <span className="text-caption opacity-70">⏎</span>
            </button>
          </div>
        )}
      </div>

      {/* Streaming / review preview */}
      {(phase === "streaming" || phase === "review") && (
        <div className="border-t border-[var(--m-border-subtle)] bg-[var(--m-bg)]">
          <div className="flex items-center gap-2 px-3.5 pb-1 pt-2">
            {phase === "streaming" ? (
              <>
                <span className="relative flex h-1.5 w-1.5">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--m-accent)] opacity-60" />
                  <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-[var(--m-accent)]" />
                </span>
                <span className="text-caption font-medium text-[var(--m-text-faint)]">
                  {t("panels.inlineEdit.editing")}
                </span>
              </>
            ) : (
              <span className="text-caption font-medium text-[var(--m-text-faint)]">
                {t("agent.previewTab")}
              </span>
            )}
          </div>
          <pre dir="ltr" className="marven-scroll max-h-[200px] overflow-auto px-3.5 pb-3 font-mono text-ui leading-5 text-[var(--m-text)] whitespace-pre-wrap">
            {cleanedStreamed || (phase === "streaming" ? " " : "")}
          </pre>
        </div>
      )}

      {/* Error state */}
      {phase === "error" && errorMsg && (
        <div className="bg-[var(--m-danger)]/10 px-3.5 py-2 text-ui text-[var(--m-danger)]">
          {errorMsg}
        </div>
      )}
    </div>
  );
}
