"use client";

// Settings → "Your data": download a backup of everything the user
// has written in Marven, or restore one (lib/backup.ts). The main window does
// the work; this asks it through window events.

import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n";
import {
  BACKUP_EXPORT_EVENT, BACKUP_RESTORE_EVENT, BackupError, backupFileName, parseBackup,
  type BackupExportRequest, type BackupRestoreRequest, type MarvenBackup,
} from "@/lib/backup";
import { Group } from "./settings/primitives";
import { quietButton } from "./settings/styles";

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

  return (
    <Group title={t("settings.general.yourData")} hint={t("settings.general.yourDataHint")}>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={quietButton} onClick={exportBackup} disabled={busy}>
          {t("settings.general.backupDownload")}
        </button>
        <button type="button" className={quietButton} onClick={() => fileRef.current?.click()} disabled={busy}>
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
      <p className="mt-3 text-caption text-[var(--m-text-muted)]">{t("settings.general.backupRestoreNote")}</p>
      {status && (
        <p
          role="status"
          className={`mt-2 text-ui ${status.kind === "error" ? "text-[var(--m-danger)]" : "text-[var(--m-success)]"}`}
        >
          {status.text}
        </p>
      )}
      {damaged && (
        <div className="mt-4 rounded-lg bg-[var(--m-warn)]/10 px-3.5 py-3">
          <p className="text-ui text-[var(--m-text)]">{t("settings.general.backupDamaged")}</p>
          <button
            type="button"
            className={`${quietButton} mt-2.5`}
            onClick={() => download("marven-damaged-copy.json", damaged)}
          >
            {t("settings.general.backupDamagedDownload")}
          </button>
        </div>
      )}
    </Group>
  );
}
