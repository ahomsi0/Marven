"use client";

import { useT } from "@/lib/i18n";
import { IconButton } from "./IconButton";
import { Icon } from "./Icons";

interface StorageWarningBannerProps {
  message: string;
  onDismiss: () => void;
}

/** Bottom-of-window notice that localStorage is nearly full. */
export function StorageWarningBanner({ message, onDismiss }: StorageWarningBannerProps) {
  const { t } = useT();
  return (
    <div
      role="alert"
      className="pop-in on-raised fixed bottom-4 left-1/2 z-[9999] flex w-max max-w-[min(520px,calc(100vw-2rem))] -translate-x-1/2 items-start gap-2.5 rounded-xl border border-[var(--m-border-subtle)] bg-[var(--m-surface-2)] py-1.5 pe-1.5 ps-3.5 shadow-2xl"
    >
      <Icon name="warning" className="mt-1.5 text-[var(--m-warn)]" />
      <p className="min-w-0 flex-1 py-[5px] text-ui text-[var(--m-text)]">{message}</p>
      <IconButton icon="x" label={t("panels.storage.dismiss")} onClick={onDismiss} />
    </div>
  );
}
