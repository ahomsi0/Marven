"use client";

import { useT } from "@/lib/i18n";
import { AlertDialog } from "./AlertDialog";

interface StopAgentModalProps {
  /** The conversation the agent works in. */
  name: string;
  onKeep: () => void;
  onStop: () => void;
}

/** Asks before opening another agent conversation stops the one at work. */
export function StopAgentModal({ name, onKeep, onStop }: StopAgentModalProps) {
  const { t } = useT();
  return (
    <AlertDialog
      title={t("stopAgent.title")}
      confirm={{ label: t("stopAgent.stop"), run: onStop, danger: true }}
      cancelLabel={t("stopAgent.keep")}
      onCancel={onKeep}
      focusCancel
    >
      {t("stopAgent.body", { name })}
    </AlertDialog>
  );
}
