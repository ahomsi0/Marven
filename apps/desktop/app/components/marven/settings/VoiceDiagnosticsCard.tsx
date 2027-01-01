"use client";

import { useT } from "@/lib/i18n";
import { Icon } from "../Icons";
import { groupTitle, hintClass } from "./styles";
import type { VoiceDiagnostics } from "./types";

const DOT = { ok: "bg-[var(--m-success)]", warn: "bg-[var(--m-warn)]", bad: "bg-[var(--m-danger)]" };
const Dot = ({ tone }: { tone: keyof typeof DOT }) => <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${DOT[tone]}`} />;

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

  return (
    <section>
      <div className="flex items-center gap-2">
        <Icon name="microphone" className="text-[var(--m-text-muted)]" />
        <h3 className={`min-w-0 flex-1 ${groupTitle}`}>{tr("settings.voice.pipeline")}</h3>
        <span className="flex shrink-0 items-center gap-2 text-ui text-[var(--m-text)]">
          <Dot tone={err ? "bad" : micOk ? "ok" : "warn"} />
          {err ? tr("settings.voice.issue") : micOk ? tr("settings.voice.ready") : tr("settings.voice.limited")}
        </span>
      </div>
      <p className={hintClass}>{tr("settings.voice.pipelineHint")}</p>
      <dl className="mt-2 divide-y divide-[var(--m-border-subtle)] text-ui">
        {rows.map(({ k, v, tone = "neutral" }) => (
          <div key={k} className="flex items-center justify-between gap-4 py-2">
            <dt className="shrink-0 text-[var(--m-text-muted)]">{k}</dt>
            <dd className="flex min-w-0 items-center gap-2 text-end">
              {tone !== "neutral" && <Dot tone={tone} />}
              <span title={v} className={`truncate ${tone === "bad" ? "text-[var(--m-danger)]" : "text-[var(--m-text)]"}`}>{v}</span>
            </dd>
          </div>
        ))}
        {d.lastHeard && (
          <div className="py-2">
            <dt className="text-[var(--m-text-muted)]">{tr("settings.voice.lastCapture")}</dt>
            <dd className="mt-1 text-[var(--m-text)]">&ldquo;{d.lastHeard}&rdquo;</dd>
          </div>
        )}
      </dl>
    </section>
  );
}
