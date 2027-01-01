"use client";

import { Trans } from "react-i18next";
import { useT } from "@/lib/i18n";
import { useOverlayGuard } from "@/lib/overlays";
import { DIALOG_BOX, DIALOG_SHADE, DIALOG_TEXT, DIALOG_TITLE } from "./AlertDialog";
import { mainButton, quietButton } from "./settings/styles";

interface DiskConflictModalProps {
  path: string;
  onReloadDisk: () => void;
  onKeepLocal: () => void;
}

export function DiskConflictModal({ path, onReloadDisk, onKeepLocal }: DiskConflictModalProps) {
  useOverlayGuard(); // the in-app browser would draw over it
  const { t } = useT();
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
      <div className={DIALOG_SHADE} aria-hidden />
      <div
        role="dialog"
        aria-modal
        aria-labelledby="disk-conflict-title"
        className={`${DIALOG_BOX} max-w-md p-5`}
      >
        <h2 id="disk-conflict-title" className={DIALOG_TITLE}>
          {t("panels.diskConflict.title")}
        </h2>
        <p className={`mt-2 ${DIALOG_TEXT}`}>
          <Trans
            t={t}
            i18nKey="panels.diskConflict.body"
            components={{ code: <code dir="ltr" className="break-all rounded-sm bg-[var(--m-surface-2)] px-1 py-0.5 font-mono text-ui text-[var(--m-text)]">{path}</code> }}
          />
        </p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onKeepLocal}
            className={quietButton}
          >
            {t("panels.diskConflict.keep")}
          </button>
          <button
            type="button"
            onClick={onReloadDisk}
            className={mainButton}
          >
            {t("panels.diskConflict.reload")}
          </button>
        </div>
      </div>
    </div>
  );
}
