"use client";

// Settings → Voice recognition → Local model. Lists the on-device models
// (transcribe.cpp, downloaded on demand with progress) above the in-browser
// Whisper models that need no separate download step.

import { useCallback, useEffect, useState } from "react";
import { useT } from "@/lib/i18n";
import {
  NATIVE_STT_MODELS,
  nativeSttBridge,
  type LocalSttModel,
  type NativeSttModel,
  type NativeSttStatus,
} from "@/lib/localStt";

const NATIVE_OPTIONS: ReadonlyArray<{ id: NativeSttModel; hintKey: string }> = [
  { id: "parakeet-v3", hintKey: "parakeetV3" },
  { id: "whisper-turbo", hintKey: "whisperTurbo" },
  { id: "whisper-small-en", hintKey: "whisperSmallEn" },
  { id: "parakeet-110m", hintKey: "parakeet110m" },
];

const BROWSER_OPTIONS = [
  { id: "whisper-tiny", label: "Whisper Tiny.en", hintKey: "whisperTiny" },
  { id: "whisper-base", label: "Whisper Base.en", hintKey: "whisperBase" },
  { id: "distil-tiny", label: "Distil-Whisper Small", hintKey: "distilTiny" },
] as const;

function Radio({ active }: { active: boolean }) {
  return (
    <span
      className={`inline-flex h-3 w-3 shrink-0 items-center justify-center rounded-full border ${
        active ? "border-[var(--m-accent)] bg-[var(--m-accent)]" : "border-[var(--m-text-faint)]"
      }`}
    >
      {active && <span className="h-1.5 w-1.5 rounded-full bg-[var(--m-bg)]" />}
    </span>
  );
}

const rowClass = (active: boolean) =>
  `flex w-full items-center gap-2 rounded-md border px-2.5 py-1.5 text-start transition-colors ${
    active
      ? "border-[var(--m-accent)] bg-[var(--m-accent)]/8"
      : "border-[var(--m-border-subtle)] hover:border-[var(--m-text-faint)] hover:bg-[var(--m-surface-2)]"
  }`;

const smallButton =
  "shrink-0 rounded-md border px-2 py-0.5 text-[12px] transition-colors disabled:opacity-40 disabled:cursor-not-allowed";

export function LocalSttModelPicker({
  value,
  onChange,
}: {
  value: LocalSttModel;
  onChange: (id: LocalSttModel) => void;
}) {
  const { t } = useT();
  const tr = t as unknown as (key: string, opts?: Record<string, unknown>) => string;
  const [status, setStatus] = useState<NativeSttStatus | null>(null);
  const [progress, setProgress] = useState<{ id: NativeSttModel; loaded: number; total: number } | null>(null);
  const [errors, setErrors] = useState<Partial<Record<NativeSttModel, string>>>({});

  const refresh = useCallback(async () => {
    const bridge = nativeSttBridge();
    if (!bridge) return;
    try {
      const next = await bridge.status();
      setStatus(next);
      // A download started before Settings was opened keeps reporting here.
      if (next.download) setProgress(next.download);
    } catch {
      /* leave the last known status */
    }
  }, []);

  useEffect(() => {
    void refresh();
    const bridge = nativeSttBridge();
    const off = bridge?.onProgress?.((p) => {
      if (p.state === "downloading") {
        setProgress({ id: p.id, loaded: p.loaded ?? 0, total: p.total ?? 0 });
        return;
      }
      setProgress(null);
      if (p.state === "error") setErrors((e) => ({ ...e, [p.id]: p.error ?? "unknown error" }));
      void refresh();
    });
    return () => off?.();
  }, [refresh]);

  async function startDownload(id: NativeSttModel) {
    const bridge = nativeSttBridge();
    if (!bridge?.download) return;
    setErrors((e) => ({ ...e, [id]: undefined }));
    setProgress({ id, loaded: 0, total: NATIVE_STT_MODELS[id].sizeMb * 1024 * 1024 });
    const result = await bridge.download(id).catch((err: unknown) => ({
      ok: false,
      cancelled: false,
      error: err instanceof Error ? err.message : String(err),
    }));
    setProgress(null);
    if (!result.ok && !result.cancelled && result.error) setErrors((e) => ({ ...e, [id]: result.error }));
    await refresh();
  }

  async function removeModel(id: NativeSttModel) {
    await nativeSttBridge()?.remove?.(id);
    await refresh();
  }

  const nativeSupported = status?.supported ?? false;

  return (
    <div className="mt-3 space-y-3">
      <p className="text-[12px] uppercase tracking-wider text-[var(--m-text-faint)]">
        {tr("settings.general.localModel")}
      </p>

      {status && (
        <div>
          <p className="mb-1.5 text-[12px] text-[var(--m-text-muted)]">{tr("settings.general.onDeviceModels")}</p>
          {!nativeSupported && (
            <p className="mb-1.5 text-[12px] text-[var(--m-text-faint)]">
              {tr("settings.general.nativeUnavailable", { reason: status.reason ?? "" })}
            </p>
          )}
          <div className="space-y-1.5">
            {NATIVE_OPTIONS.map((opt) => {
              const active = value === opt.id;
              const installed = status.models[opt.id]?.installed ?? false;
              const downloading = progress?.id === opt.id;
              const pct = downloading && progress.total ? Math.floor((progress.loaded / progress.total) * 100) : 0;
              const error = errors[opt.id];
              let note: string | null = null;
              if (error) note = tr("settings.general.nativeDownloadFailed", { error });
              else if (installed) note = tr("settings.general.modelInstalled");
              else if (active && !downloading) note = tr("settings.general.nativeNotDownloaded");
              return (
                <div key={opt.id} className={rowClass(active)}>
                  <button
                    type="button"
                    onClick={() => onChange(opt.id)}
                    aria-pressed={active}
                    disabled={!nativeSupported}
                    className="flex min-w-0 flex-1 items-center gap-2 text-start disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Radio active={active} />
                    <div className="min-w-0 flex-1">
                      <div className={`text-[12px] font-medium ${active ? "text-[var(--m-accent)]" : "text-[var(--m-text)]"}`}>
                        {NATIVE_STT_MODELS[opt.id].label}
                      </div>
                      <div className="text-[12px] text-[var(--m-text-faint)]">{tr(`settings.localModels.${opt.hintKey}`)}</div>
                      {note && (
                        <div className={`text-[12px] ${error ? "text-[var(--m-danger)]" : "text-[var(--m-text-muted)]"}`}>{note}</div>
                      )}
                      {downloading && (
                        <div className="mt-1 h-1 w-full overflow-hidden rounded bg-[var(--m-surface-2)]">
                          <div className="h-full bg-[var(--m-accent)] transition-[width]" style={{ width: `${pct}%` }} />
                        </div>
                      )}
                    </div>
                  </button>
                  {nativeSupported && (
                    downloading ? (
                      <button
                        type="button"
                        onClick={() => void nativeSttBridge()?.cancelDownload?.()}
                        className={`${smallButton} border-[var(--m-border)] text-[var(--m-text-muted)] hover:bg-[var(--m-surface-2)]`}
                      >
                        {pct}% · {tr("settings.general.cancelDownload")}
                      </button>
                    ) : installed ? (
                      <button
                        type="button"
                        onClick={() => void removeModel(opt.id)}
                        className={`${smallButton} border-[var(--m-border)] text-[var(--m-text-muted)] hover:bg-[var(--m-surface-2)]`}
                      >
                        {tr("settings.general.deleteModel")}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void startDownload(opt.id)}
                        disabled={!!progress}
                        className={`${smallButton} border-[var(--m-accent)]/30 bg-[var(--m-accent)]/10 text-[var(--m-accent)] hover:bg-[var(--m-accent)]/15`}
                      >
                        {tr("settings.general.downloadModel", { size: NATIVE_STT_MODELS[opt.id].sizeMb })}
                      </button>
                    )
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div>
        {status && <p className="mb-1.5 text-[12px] text-[var(--m-text-muted)]">{tr("settings.general.browserModels")}</p>}
        <div className="space-y-1.5">
          {BROWSER_OPTIONS.map((opt) => {
            const active = value === opt.id;
            return (
              <button key={opt.id} type="button" onClick={() => onChange(opt.id)} aria-pressed={active} className={rowClass(active)}>
                <Radio active={active} />
                <div className="min-w-0 flex-1">
                  <div className={`text-[12px] font-medium ${active ? "text-[var(--m-accent)]" : "text-[var(--m-text)]"}`}>{opt.label}</div>
                  <div className="text-[12px] text-[var(--m-text-faint)]">{tr(`settings.localModels.${opt.hintKey}`)}</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
