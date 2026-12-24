"use client";

import { useT } from "@/lib/i18n";
import { AlertDialog, DialogFileList } from "./AlertDialog";

interface UnsavedChangesModalProps {
  paths: string[];
  onSave: () => void;
  onDiscard: () => void;
  onCancel: () => void;
}

/** Asks what to do with edits that aren't on disk before a tab or folder closes. */
export function UnsavedChangesModal({ paths, onSave, onDiscard, onCancel }: UnsavedChangesModalProps) {
  const { t } = useT();
  return (
    <AlertDialog
      title={t("unsaved.title")}
      confirm={{ label: t("common.save"), run: onSave }}
      other={{ label: t("unsaved.discard"), run: onDiscard }}
      onCancel={onCancel}
    >
      <p>{t("unsaved.body")}</p>
      <DialogFileList paths={paths} />
    </AlertDialog>
  );
}
