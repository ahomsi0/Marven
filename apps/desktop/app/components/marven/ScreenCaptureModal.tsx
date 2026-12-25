"use client";

import { useT } from "@/lib/i18n";
import type { AIProvider } from "@/types";
import { AlertDialog } from "./AlertDialog";
import { PROVIDER_LABELS, shortModelName } from "./ModelSelector";

interface ScreenCaptureModalProps {
  provider: AIProvider;
  model: string;
  onSend: () => void;
  onSendWithout: () => void;
  onCancel: () => void;
}

/** Asks before a picture of the screen is taken and sent to a model. */
export function ScreenCaptureModal({ provider, model, onSend, onSendWithout, onCancel }: ScreenCaptureModalProps) {
  const { t } = useT();
  return (
    <AlertDialog
      title={t("screen.title")}
      confirm={{ label: t("screen.send"), run: onSend }}
      other={{ label: t("screen.without"), run: onSendWithout }}
      onCancel={onCancel}
      focusCancel
    >
      <p>{t("screen.body", { model: shortModelName(model), provider: PROVIDER_LABELS[provider] ?? provider })}</p>
    </AlertDialog>
  );
}
