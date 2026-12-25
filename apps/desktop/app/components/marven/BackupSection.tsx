"use client";

// Settings → General → "Your data": download a backup of everything the user
// has written in Marven, or restore one (lib/backup.ts). The main window does
// the work; this asks it through window events.

import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n";
import {
  BACKUP_EXPORT_EVENT, BACKUP_RESTORE_EVENT, BackupError, backupFileName, parseBackup,
  type BackupExportRequest, type BackupRestoreRequest, type MarvenBackup,
} from "@/lib/backup";

const CORRUPT_BACKUP_KEY = "marven_storage_corrupt_backup_v1";

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function BackupSection({ appVersion }: { appVersion?: string }) {
  const { t } = useT();
  const fileRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [damaged, setDamaged] = useState<string | null>(null);

  useEffect(() => {
    try {
      setDamaged(localStorage.getItem(CORRUPT_BACKUP_KEY));
    } catch {
      setDamaged(null);
    }
  }, []);

  function exportBackup() {
    setStatus(null);
    const detail: BackupExportRequest = {
      onReady: (backup: MarvenBackup) => {
        const name = backupFileName();
        download(name, JSON.stringify(appVersion ? { ...backup, appVersion } : backup, null, 2));
        setStatus({ kind: "ok", text: t("settings.general.backupSaved", { name }) });
      },
    };
    window.dispatchEvent(new CustomEvent(BACKUP_EXPORT_EVENT, { detail }));
  }

  async function restoreFrom(file: File) {
    setBusy(true);
    setStatus(null);
    try {
      const backup = parseBackup(await file.text());
      const detail: BackupRestoreRequest = {
        backup,
        onDone: (summary) => setStatus({ kind: "ok", text: summary }),
      };
      window.dispatchEvent(new CustomEvent(BACKUP_RESTORE_EVENT, { detail }));
    } catch (err) {
      const message = err instanceof BackupError ? err.message : err instanceof Error ? err.message : String(err);
      setStatus({ kind: "error", text: t("settings.general.backupFailed", { message }) });
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  const button =
    "rounded-lg border border-[var(--m-border)] bg-[var(--m-surface)] px-3 py-1.5 text-[12px] text-[var(--m-text)] hover:border-[var(--m-accent)]/50 disabled:opacity-50";

  return (
    <div>
      <h3 className="mb-1 text-[13px] font-medium text-[var(--m-text)]">{t("settings.general.yourData")}</h3>
      <p className="mb-3 text-[12px] text-[var(--m-text-faint)]">{t("settings.general.yourDataHint")}</p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={button} onClick={exportBackup} disabled={busy}>
          {t("settings.general.backupDownload")}
        </button>
        <button type="button" className={button} onClick={() => fileRef.current?.click()} disabled={busy}>
          {busy ? t("settings.general.backupWorking") : t("settings.general.backupRestore")}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void restoreFrom(f);
          }}
        />
      </div>
      <p className="mt-2 text-[12px] text-[var(--m-text-faint)]">{t("settings.general.backupRestoreNote")}</p>
      {status && (
        <p
          role="status"
          className={`mt-2 text-[12px] ${status.kind === "error" ? "text-[var(--m-danger)]" : "text-[var(--m-accent)]"}`}
        >
          {status.text}
        </p>
      )}
      {damaged && (
        <div className="mt-3 rounded-lg border border-[var(--m-warn)]/40 bg-[var(--m-warn)]/5 px-3 py-2">
          <p className="text-[12px] text-[var(--m-text-muted)]">{t("settings.general.backupDamaged")}</p>
          <button
            type="button"
            className={`${button} mt-2`}
            onClick={() => download("marven-damaged-copy.json", damaged)}
          >
            {t("settings.general.backupDamagedDownload")}
          </button>
        </div>
      )}
    </div>
  );
}
