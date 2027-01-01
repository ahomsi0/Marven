"use client";

import { useState } from "react";
import { useT } from "@/lib/i18n";
import type { BrowserTab } from "@/lib/inAppBrowser";
import { Icon } from "../Icons";
import { inputClass, mainButton, quietButton } from "../settings/styles";

/**
 * Shown in place of the page when a server (or proxy) asks for a username
 * and password. The details go only to that server, through the main process.
 */
export function AuthPrompt({
  auth,
  onSubmit,
  onCancel,
}: {
  auth: NonNullable<BrowserTab["auth"]>;
  onSubmit: (username: string, password: string) => void;
  onCancel: () => void;
}) {
  const { t } = useT();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (username) onSubmit(username, password);
      }}
      className="absolute inset-0 flex flex-col items-center justify-center gap-3 overflow-y-auto px-6 text-center"
    >
      <Icon name="lock" className="h-7 w-7 text-[var(--m-text-faint)]" />
      <p className="text-title font-semibold text-[var(--m-text)]">{auth.isProxy ? t("browser.authProxyTitle") : t("browser.authTitle")}</p>
      <p dir="ltr" className="max-w-[320px] break-words font-mono text-caption text-[var(--m-text-muted)]">
        {auth.host}
      </p>
      {auth.realm && (
        <p dir="auto" className="max-w-[320px] break-words text-ui text-[var(--m-text-muted)]">
          {t("browser.authRealm", { realm: auth.realm })}
        </p>
      )}
      <div className="flex w-full max-w-[260px] flex-col gap-2">
        <input
          autoFocus
          dir="ltr"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          autoComplete="username"
          placeholder={t("browser.authUsername")}
          aria-label={t("browser.authUsername")}
          className={inputClass}
        />
        <input
          type="password"
          dir="ltr"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          placeholder={t("browser.authPassword")}
          aria-label={t("browser.authPassword")}
          className={inputClass}
        />
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onCancel}
          className={quietButton}
        >
          {t("browser.cancel")}
        </button>
        <button
          type="submit"
          disabled={!username}
          className={mainButton}
        >
          {t("browser.authSignIn")}
        </button>
      </div>
    </form>
  );
}
