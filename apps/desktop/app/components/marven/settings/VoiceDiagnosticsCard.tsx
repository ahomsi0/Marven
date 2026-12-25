"use client";

import { useT } from "@/lib/i18n";
import type { VoiceDiagnostics } from "./types";

export function VoiceDiagnosticsCard({
  d,
}: {
  d: VoiceDiagnostics;
}) {
  const { t: tr } = useT();
  const micOk = d.isVoiceSupported;
  const err = d.voiceError;
  const rows: Array<{
    k: string;
    v: string;
    tone?: "ok" | "warn" | "bad" | "neutral";
  }> = [
    { k: tr("settings.voice.microphone"), v: micOk ? tr("settings.voice.available") : tr("settings.voice.unavailable"), tone: micOk ? "ok" : "bad" },
    { k: tr("settings.voice.voiceState"), v: d.voiceState.replace(/-/g, " "), tone: "neutral" },
    { k: tr("settings.voice.wakeWord"), v: d.wakeEnabled ? tr("settings.voice.on") : tr("settings.voice.off"), tone: d.wakeEnabled ? "ok" : "neutral" },
    { k: tr("settings.voice.speech"), v: d.speechEnabled ? tr("settings.voice.on") : tr("settings.voice.off"), tone: d.speechEnabled ? "ok" : "neutral" },
    { k: tr("settings.voice.transcription"), v: d.sttProvider === "groq" ? tr("settings.voice.groqCloud") : tr("settings.voice.local"), tone: "neutral" },
    { k: tr("settings.voice.speechEngine"), v: d.ttsProvider === "elevenlabs" ? "ElevenLabs" : tr("settings.voice.system"), tone: "neutral" },
    { k: tr("settings.voice.audioOut"), v: d.isSpeakingNow ? tr("settings.voice.playing") : tr("settings.voice.idle"), tone: d.isSpeakingNow ? "warn" : "neutral" },
    {
      k: tr("settings.voice.lastError"),
      v: err ?? tr("settings.voice.none"),
      tone: err ? "bad" : "ok",
    },
  ];

  const toneClass = (tone: NonNullable<(typeof rows)[0]["tone"]>) => {
    if (tone === "ok") return "bg-[var(--m-success)]/12 text-[var(--m-success)]";
    if (tone === "warn") return "bg-[var(--m-warn)]/12 text-[var(--m-warn)]";
    if (tone === "bad") return "bg-[var(--m-danger)]/12 text-[var(--m-danger)]";
    return "bg-[var(--m-surface-2)] text-[var(--m-text-muted)]";
  };

  return (
    <div className="mt-4 overflow-hidden rounded-xl border border-[var(--m-border-subtle)] bg-[var(--m-bg)]">
      <div className="flex items-center gap-3 border-b border-[var(--m-border-subtle)] px-3.5 py-2.5">
        <div
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
            err
              ? "border-[var(--m-danger)]/40 bg-[var(--m-danger)]/10"
              : micOk
                ? "border-[var(--m-accent)]/25 bg-[var(--m-accent)]/8"
                : "border-[var(--m-border-subtle)] bg-[var(--m-surface-2)]"
          }`}
          aria-hidden
        >
          <svg className="h-4 w-4 text-[var(--m-text-muted)]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 14a3 3 0 003-3V5a3 3 0 10-6 0v6a3 3 0 003 3z" />
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 11a7 7 0 01-14 0M12 19v-3" />
          </svg>
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[12px] font-medium text-[var(--m-text)]">{tr("settings.voice.pipeline")}</p>
          <p className="truncate text-[12px] text-[var(--m-text-faint)]">
            {tr("settings.voice.pipelineHint")}
          </p>
        </div>
        <span
          className={`shrink-0 rounded-sm px-2 py-0.5 text-[12px] font-semibold uppercase tracking-wide ${
            err ? "bg-[var(--m-danger)]/15 text-[var(--m-danger)]" : micOk ? "bg-[var(--m-accent)]/15 text-[var(--m-accent)]" : "bg-[var(--m-surface-2)] text-[var(--m-text-faint)]"
          }`}
        >
          {err ? tr("settings.voice.issue") : micOk ? tr("settings.voice.ready") : tr("settings.voice.limited")}
        </span>
      </div>
      <dl className="divide-y divide-[var(--m-border-subtle)] px-1">
        {rows.map(({ k, v, tone = "neutral" }) => (
          <div key={k} className="flex items-center justify-between gap-3 px-3 py-2">
            <dt className="shrink-0 text-[12px] text-[var(--m-text-faint)]">{k}</dt>
            <dd className="min-w-0 text-end">
              <span className={`inline-block max-w-[min(200px,55vw)] truncate rounded-md px-2 py-0.5 text-[12px] font-medium ${toneClass(tone)}`}>
                {v}
              </span>
            </dd>
          </div>
        ))}
      </dl>
      {d.lastHeard ? (
        <div className="border-t border-[var(--m-border-subtle)] bg-[var(--m-surface)]/60 px-3.5 py-2.5">
          <p className="text-[12px] font-semibold uppercase tracking-wider text-[var(--m-text-faint)]">{tr("settings.voice.lastCapture")}</p>
          <p className="mt-1 font-mono text-[12px] leading-snug text-[var(--m-text-muted)]">&ldquo;{d.lastHeard}&rdquo;</p>
        </div>
      ) : null}
    </div>
  );
}
