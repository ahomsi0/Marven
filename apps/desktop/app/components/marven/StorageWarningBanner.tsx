"use client";

import { useT } from "@/lib/i18n";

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
      style={{
        position: "fixed",
        bottom: 16,
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 9999,
        maxWidth: 520,
        display: "flex",
        alignItems: "flex-start",
        gap: 12,
        padding: "10px 14px",
        borderRadius: 8,
        fontSize: 13,
        lineHeight: 1.4,
        background: "var(--m-surface-raised, #2a2a2a)",
        color: "var(--m-text, #eee)",
        border: "1px solid var(--m-border, #444)",
        boxShadow: "0 4px 16px rgba(0,0,0,0.4)",
      }}
    >
      <span>{message}</span>
      <button
        onClick={onDismiss}
        aria-label={t("panels.storage.dismiss")}
        style={{
          background: "transparent",
          border: "none",
          color: "var(--m-text-muted, #aaa)",
          cursor: "pointer",
          fontSize: 16,
          lineHeight: 1,
          padding: 0,
        }}
      >
        ×
      </button>
    </div>
  );
}
