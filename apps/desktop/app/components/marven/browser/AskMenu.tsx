"use client";

import { useT } from "@/lib/i18n";
import { Icon } from "../Icons";
import { menuClass, menuIcon, menuItem } from "../settings/styles";

export type AskKind = "ask" | "summarise";

interface AskMenuProps {
  busy: boolean;
  failed: boolean;
  onPick: (kind: AskKind) => void;
}

/** "Ask Marven" menu: send the current page to the chat input. */
export function AskMenu({ busy, failed, onPick }: AskMenuProps) {
  const { t } = useT();

  return (
    <div role="menu" className={`absolute end-0 top-full z-30 mt-1.5 w-60 ${menuClass}`}>
      <button type="button" role="menuitem" autoFocus disabled={busy} className={menuItem} onClick={() => onPick("ask")}>
        <Icon name="chat-circle" className={menuIcon} />
        {t("browser.askAboutPage")}
      </button>
      <button type="button" role="menuitem" disabled={busy} className={menuItem} onClick={() => onPick("summarise")}>
        <Icon name="list-bullets" className={menuIcon} />
        {t("browser.summarisePage")}
      </button>
      {(busy || failed) && (
        <p role="status" className={`px-2.5 py-1.5 text-caption ${failed ? "text-[var(--m-danger)]" : "text-[var(--m-text-muted)]"}`}>
          {failed ? t("browser.askFailed") : t("browser.readingPage")}
        </p>
      )}
    </div>
  );
}
