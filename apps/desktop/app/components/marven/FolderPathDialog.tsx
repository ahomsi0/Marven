"use client";

import { useT } from "@/lib/i18n";
import { useOverlayGuard } from "@/lib/overlays";
import { DIALOG_BOX, DIALOG_SHADE, DIALOG_TITLE } from "./AlertDialog";
import { inputClass, mainButton, quietButton } from "./settings/styles";

interface FolderPathDialogProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
}

/** Asks for a folder path to open as the workspace (when there's no native folder picker). */
export function FolderPathDialog({ value, onChange, onSubmit, onCancel }: FolderPathDialogProps) {
  useOverlayGuard();
  const { t } = useT();
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className={DIALOG_SHADE} aria-hidden />
      <div role="dialog" aria-modal="true" aria-labelledby="folder-path-label" className={`${DIALOG_BOX} max-w-[480px] p-5`}>
        <p id="folder-path-label" className={`mb-3 ${DIALOG_TITLE}`}>{t("panels.folderPath.prompt")}</p>
        <input
          autoFocus
          type="text"
          dir="ltr"
          aria-labelledby="folder-path-label"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") onSubmit();
            if (e.key === "Escape") onCancel();
          }}
          placeholder="/Users/you/my-project"
          className={`${inputClass} font-mono`}
        />
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className={quietButton}
          >
            {t("common.cancel")}
          </button>
          <button
            type="button"
            onClick={onSubmit}
            className={mainButton}
          >
            {t("panels.folderPath.open")}
          </button>
        </div>
      </div>
    </div>
  );
}
