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
import { RadioDot } from "./settings/primitives";
import { pressRow, quietButton } from "./settings/styles";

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

const listLabel = "mb-1 text-caption font-medium text-[var(--m-text-faint)]";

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
    <div className="mt-6 space-y-4">
      <p className="text-row font-medium text-[var(--m-text)]">
        {tr("settings.general.localModel")}
      </p>

      {status && (
        <div>
          <p className={listLabel}>{tr("settings.general.onDeviceModels")}</p>
          {!nativeSupported && (
            <p className="mb-1.5 text-ui text-[var(--m-text-muted)]">
              {tr("settings.general.nativeUnavailable", { reason: status.reason ?? "" })}
            </p>
          )}
          <div>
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
                <div key={opt.id} className={pressRow}>
                  <button
                    type="button"
                    onClick={() => onChange(opt.id)}
                    aria-pressed={active}
                    disabled={!nativeSupported}
                    className="flex min-w-0 flex-1 items-center gap-3 text-start disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <RadioDot active={active} />
                    <div className="min-w-0 flex-1">
                      <div className="text-row text-[var(--m-text)]">
                        {NATIVE_STT_MODELS[opt.id].label}
                      </div>
                      <div className="text-ui text-[var(--m-text-muted)]">{tr(`settings.localModels.${opt.hintKey}`)}</div>
                      {note && (
                        <div className={`text-caption ${error ? "text-[var(--m-danger)]" : "text-[var(--m-text-muted)]"}`}>{note}</div>
                      )}
                      {downloading && (
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--m-surface-3)]">
                          <div className="h-full rounded-full bg-[var(--m-accent)] transition-[width]" style={{ width: `${pct}%` }} />
                        </div>
                      )}
                    </div>
                  </button>
                  {nativeSupported && (
                    downloading ? (
                      <button
                        type="button"
                        onClick={() => void nativeSttBridge()?.cancelDownload?.()}
                        className={quietButton}
                      >
                        {pct}% · {tr("settings.general.cancelDownload")}
                      </button>
                    ) : installed ? (
                      <button
                        type="button"
                        onClick={() => void removeModel(opt.id)}
                        className={quietButton}
                      >
                        {tr("settings.general.deleteModel")}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void startDownload(opt.id)}
                        disabled={!!progress}
                        className={quietButton}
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
        {status && <p className={listLabel}>{tr("settings.general.browserModels")}</p>}
        <div>
          {BROWSER_OPTIONS.map((opt) => {
            const active = value === opt.id;
            return (
              <button key={opt.id} type="button" onClick={() => onChange(opt.id)} aria-pressed={active} className={pressRow}>
                <RadioDot active={active} />
                <div className="min-w-0 flex-1">
                  <div className="text-row text-[var(--m-text)]">{opt.label}</div>
                  <div className="text-ui text-[var(--m-text-muted)]">{tr(`settings.localModels.${opt.hintKey}`)}</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
