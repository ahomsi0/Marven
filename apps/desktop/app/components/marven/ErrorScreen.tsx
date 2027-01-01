"use client";

import { useState } from "react";
import { useT } from "@/lib/i18n";
import { copyText } from "@/lib/copyText";
import { MarvenLogo } from "./MarvenLogo";
import { mainButton, quietButton } from "./settings/styles";
import { TitleBar } from "./TitleBar";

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
        <MarvenLogo size={40} decorative />
        <h1 className="mt-4 text-page font-semibold">{t("crash.title")}</h1>
        <p className="mt-2 text-body text-[var(--m-text-muted)]">{t("crash.body")}</p>
        <div className="mt-5 flex flex-wrap gap-2">
          <button
            type="button"
            autoFocus
            onClick={() => window.location.reload()}
            className={mainButton}
          >
            {t("crash.reload")}
          </button>
          <button
            type="button"
            onClick={async () => setCopied(await copyText(details))}
            className={quietButton}
          >
            {copied ? t("common.copied") : t("crash.copy")}
          </button>
        </div>
        <p dir="ltr" className="mt-5 break-words font-mono text-caption text-[var(--m-text-muted)]">{error.message}</p>
      </main>
    </div>
  );
}
