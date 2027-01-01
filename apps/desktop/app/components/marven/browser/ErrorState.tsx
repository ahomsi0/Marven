"use client";

import { Icon } from "../Icons";
import { quietButton } from "../settings/styles";
import { useT } from "@/lib/i18n";
import type { BrowserError } from "@/lib/inAppBrowser";

/** Shown in place of the page when the active tab failed to load or crashed. */
export function ErrorState({ error, onRetry }: { error: BrowserError; onRetry: () => void }) {
  const { t } = useT();
  const title =
    error.kind === "certificate"
      ? t("browser.errorCertificate")
      : error.kind === "crashed"
        ? t("browser.errorCrashed")
        : t("browser.errorUnreachable");

  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
      <Icon name={error.kind === "unreachable" ? "globe" : "warning"} className="h-7 w-7 text-[var(--m-text-faint)]" />
      <p className="text-title font-semibold text-[var(--m-text)]">{title}</p>
      <p dir="ltr" className="max-w-[320px] break-words font-mono text-caption text-[var(--m-text-muted)]">
        {error.description}
      </p>
      {error.kind !== "certificate" && (
        <button
          type="button"
          onClick={onRetry}
          className={quietButton}
        >
          {error.kind === "crashed" ? t("browser.reload") : t("browser.retry")}
        </button>
      )}
    </div>
  );
}
