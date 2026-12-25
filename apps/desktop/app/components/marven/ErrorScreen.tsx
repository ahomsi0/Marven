"use client";

import { useState } from "react";
import { useT } from "@/lib/i18n";
import { copyText } from "@/lib/copyText";
import { TitleBar } from "./TitleBar";

const BUTTON = "rounded-md border px-3 py-1.5 text-[13px]";

/** Shown in place of the window when Marven itself couldn't be drawn. */
export function ErrorScreen({ error }: { error: Error }) {
  const { t } = useT();
  const [copied, setCopied] = useState(false);
  const details = error.stack || `${error.name}: ${error.message}`;
  return (
    <div className="flex h-dvh flex-col bg-[var(--m-bg)] text-[var(--m-text)]">
      {/* The window can still be moved and closed. */}
      <TitleBar />
      <main role="alert" className="m-auto w-full max-w-[460px] px-6 pb-16">
        <h1 className="text-[18px] font-semibold">{t("crash.title")}</h1>
        <p className="mt-2 text-[13px] leading-relaxed text-[var(--m-text-muted)]">{t("crash.body")}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            autoFocus
            onClick={() => window.location.reload()}
            className={`${BUTTON} border-[var(--m-accent)]/50 bg-[var(--m-accent)]/15 text-[var(--m-accent)] hover:bg-[var(--m-accent)]/25`}
          >
            {t("crash.reload")}
          </button>
          <button
            type="button"
            onClick={async () => setCopied(await copyText(details))}
            className={`${BUTTON} border-[var(--m-border)] text-[var(--m-text)] hover:bg-[var(--m-surface-2)]`}
          >
            {copied ? t("common.copied") : t("crash.copy")}
          </button>
        </div>
        <p dir="ltr" className="mt-5 break-words font-mono text-[12px] text-[var(--m-text-faint)]">{error.message}</p>
      </main>
    </div>
  );
}
