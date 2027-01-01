"use client";

import { useEffect, useRef, useState } from "react";
import { IconButton } from "./IconButton";
import { Icon } from "./Icons";
import { ProfileAvatar } from "./ProfileAvatar";
import type { ProfileAvatar as Avatar } from "@/lib/userProfile";
import { openSettingsPage } from "@/lib/settingsNav";
import { REPO_URL } from "@/lib/glitchReport";
import { useT } from "@/lib/i18n";
import { updateTimeLeft } from "@/lib/updateTimeLeft";
import { useUpdateStatus } from "@/hooks/useUpdateStatus";
import { formatBinding, isMacPlatform, loadKeybindings } from "@/lib/keybindings";
import { LanguageModal } from "./LanguageModal";
import { menuClass, menuIcon, menuItem, menuLine } from "./settings/styles";

interface AccountBarProps {
  userName?: string;
  /** Your picture (Settings → Profile); unset shows your initial. */
  userAvatar?: Avatar;
  appVersion?: string;
  onOpenSettings: () => void;
}

const LINKS = [
  { key: "releaseNotes", url: `${REPO_URL}/releases` },
  { key: "privacyPolicy", url: `${REPO_URL}/blob/master/PRIVACY.md` },
  { key: "sourceCode", url: REPO_URL },
] as const;

const LINK =
  "whitespace-nowrap rounded-sm py-1.5 text-caption text-[var(--m-text-muted)] transition-colors hover:text-[var(--m-text)] hover:underline";

function openExternal(url: string) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const el = (window as any).marvenElectron;
  if (el?.openExternal) void el.openExternal(url, "default").catch(() => {});
  else window.open(url, "_blank", "noopener,noreferrer");
}

/**
 * Sidebar footer: a flat row with your picture and name, which opens a short
 * menu (Profile, Settings, Language, help, with the release notes, privacy
 * policy and source links underneath), and a gear that opens Settings directly.
 * A line in the menu follows an update while it downloads; a dot on the picture
 * and that line say when it is ready.
 */
export function AccountBar({ userName, userAvatar, appVersion, onOpenSettings }: AccountBarProps) {
  const [open, setOpen] = useState(false);
  const [languageOpen, setLanguageOpen] = useState(false);
  const [settingsKey, setSettingsKey] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const { t, i18n } = useT();
  const { update } = useUpdateStatus();
  const updateReady = update.type === "ready";

  const name = userName?.trim() || t("account.you");

  useEffect(() => {
    if (!open) return;
    // The user's own shortcut for Settings (Settings → Keyboard can change it).
    setSettingsKey(formatBinding("open-settings", isMacPlatform(), loadKeybindings()));
    function handleOutside(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  function openPage(page: "profile" | "about") {
    setOpen(false);
    // Open Settings the usual way (a window in chat mode, a tab in agent mode),
    // then ask for the page: Settings picks the request up as it opens.
    onOpenSettings();
    openSettingsPage({ page });
  }

  function openLink(url: string) {
    openExternal(url);
    setOpen(false);
  }

  return (
    <div ref={rootRef} className="relative px-2 pb-2.5 pt-1.5">
      {languageOpen && <LanguageModal onClose={() => setLanguageOpen(false)} />}
      {open && (
        <div
          role="menu"
          className={`absolute bottom-full start-2 end-2 z-50 mb-1 ${menuClass}`}
        >
          {(update.type === "available" || update.type === "progress") && (
            <button type="button" role="menuitem" onClick={() => openPage("about")} className={menuItem}>
              <Icon name="download-simple" className={menuIcon} />
              <span className="min-w-0">
                <span className="block">{t("settings.about.downloading", { version: update.version })}</span>
                {update.type === "progress" && (
                  <span className="block text-caption text-[var(--m-text-muted)]">
                    {[`${update.percent ?? 0}%`, updateTimeLeft(update, t, i18n.language)].filter(Boolean).join(" · ")}
                  </span>
                )}
              </span>
            </button>
          )}
          {updateReady && (
            <button type="button" role="menuitem" onClick={() => openPage("about")} className={`${menuItem} font-medium`}>
              <Icon name="download-simple" className="text-[var(--m-accent)]" />
              {t("account.updateTo", { version: update.version })}
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => openPage("profile")}
            className={menuItem}
          >
            <Icon name="user" className={menuIcon} />
            {t("account.profile")}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => { setOpen(false); onOpenSettings(); }}
            className={menuItem}
          >
            <Icon name="gear-six" className={menuIcon} />
            {t("common.settings")}
            {settingsKey && <span className="ms-auto text-caption text-[var(--m-text-faint)]">{settingsKey}</span>}
          </button>
          <button
            type="button"
            role="menuitem"
            aria-haspopup="dialog"
            onClick={() => { setOpen(false); setLanguageOpen(true); }}
            className={menuItem}
          >
            <Icon name="globe" className={menuIcon} />
            {t("account.language")}
          </button>
          <button type="button" role="menuitem" onClick={() => openLink(`${REPO_URL}#readme`)} className={menuItem}>
            <Icon name="question" className={menuIcon} />
            {t("account.getHelp")}
            {appVersion && (
              <span className="ms-auto text-caption text-[var(--m-text-faint)]" title={t("account.version", { version: appVersion })}>
                v{appVersion}
              </span>
            )}
          </button>

          <div className={menuLine} />

          <div className="flex flex-wrap items-center gap-x-2.5 px-2.5">
            {LINKS.map((link) => (
              <button key={link.key} type="button" role="menuitem" onClick={() => openLink(link.url)} className={LINK}>
                {t(`account.${link.key}`)}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="on-raised flex items-center gap-1">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={[name, t("account.menu"), updateReady && t("account.updateReady")].filter(Boolean).join(" · ")}
          title={updateReady ? t("account.updateReady") : name}
          className={`flex min-w-0 flex-1 items-center gap-2.5 rounded-md p-1 pe-2 text-start transition-colors duration-150 active:bg-[var(--m-surface-3)] ${
            open ? "bg-[var(--m-row)]" : "hover:bg-[var(--m-row)]"
          }`}
        >
          <span className="relative shrink-0">
            <ProfileAvatar avatar={userAvatar} name={name} size={28} />
            {updateReady && (
              <span aria-hidden className="absolute -end-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-[var(--m-sidebar)] bg-[var(--m-accent)]" />
            )}
          </span>
          <span className="truncate text-row font-medium text-[var(--m-text)]">{name}</span>
        </button>
        <IconButton icon="gear-six" label={t("common.settings")} onClick={() => { setOpen(false); onOpenSettings(); }} />
      </div>
    </div>
  );
}
