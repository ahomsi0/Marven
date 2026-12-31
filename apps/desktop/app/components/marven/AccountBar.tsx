"use client";

import { useEffect, useRef, useState } from "react";
import { DownloadIcon, GearIcon, GlobeIcon, HelpCircleIcon, UserIcon } from "./Icons";
import { ProfileAvatar } from "./ProfileAvatar";
import type { ProfileAvatar as Avatar } from "@/lib/userProfile";
import { openSettingsPage } from "@/lib/settingsNav";
import { REPO_URL } from "@/lib/glitchReport";
import { useT } from "@/lib/i18n";
import { updateTimeLeft } from "@/lib/updateTimeLeft";
import { useUpdateStatus } from "@/hooks/useUpdateStatus";
import { formatBinding, isMacPlatform, loadKeybindings } from "@/lib/keybindings";
import { LanguageModal } from "./LanguageModal";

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

const MENU_ITEM =
  "flex w-full items-center gap-2.5 rounded-[7px] px-[9px] py-[7px] text-start text-[13px] text-[var(--m-text)] outline-none hover:bg-[var(--m-surface-3)] focus-visible:bg-[var(--m-surface-3)]";
const MENU_ICON = "h-[15px] w-[15px] shrink-0 text-[var(--m-text-muted)]";
const LINK =
  "whitespace-nowrap rounded text-[12px] tracking-[-0.01em] text-[var(--m-text-muted)] outline-none hover:text-[var(--m-text)] focus-visible:text-[var(--m-text)] focus-visible:underline";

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
    <div ref={rootRef} className="relative border-t border-[var(--m-border-subtle)] px-2 py-2">
      {languageOpen && <LanguageModal onClose={() => setLanguageOpen(false)} />}
      {open && (
        <div
          role="menu"
          className="absolute bottom-full start-2 end-2 z-50 mb-1.5 rounded-xl border border-[var(--m-border-subtle)] bg-[var(--m-surface-2)] p-[5px] shadow-2xl"
        >
          {(update.type === "available" || update.type === "progress") && (
            <button type="button" role="menuitem" onClick={() => openPage("about")} className={MENU_ITEM}>
              <DownloadIcon className={MENU_ICON} />
              <span className="min-w-0">
                <span className="block">{t("settings.about.downloading", { version: update.version })}</span>
                {update.type === "progress" && (
                  <span className="block text-[12px] text-[var(--m-text-muted)]">
                    {[`${update.percent ?? 0}%`, updateTimeLeft(update, t, i18n.language)].filter(Boolean).join(" · ")}
                  </span>
                )}
              </span>
            </button>
          )}
          {updateReady && (
            <button type="button" role="menuitem" onClick={() => openPage("about")} className={`${MENU_ITEM} font-medium`}>
              <DownloadIcon className="h-[15px] w-[15px] shrink-0 text-[var(--m-accent)]" />
              {t("account.updateTo", { version: update.version })}
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => openPage("profile")}
            className={MENU_ITEM}
          >
            <UserIcon className={MENU_ICON} />
            {t("account.profile")}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => { setOpen(false); onOpenSettings(); }}
            className={MENU_ITEM}
          >
            <GearIcon className={MENU_ICON} />
            {t("common.settings")}
            {settingsKey && <span className="ms-auto text-[12px] text-[var(--m-text-faint)]">{settingsKey}</span>}
          </button>
          <button
            type="button"
            role="menuitem"
            aria-haspopup="dialog"
            onClick={() => { setOpen(false); setLanguageOpen(true); }}
            className={MENU_ITEM}
          >
            <GlobeIcon className={MENU_ICON} />
            {t("account.language")}
          </button>
          <button type="button" role="menuitem" onClick={() => openLink(`${REPO_URL}#readme`)} className={MENU_ITEM}>
            <HelpCircleIcon className={MENU_ICON} />
            {t("account.getHelp")}
            {appVersion && (
              <span className="ms-auto text-[12px] text-[var(--m-text-faint)]" title={t("account.version", { version: appVersion })}>
                v{appVersion}
              </span>
            )}
          </button>

          <div className="mx-1.5 my-1 h-px bg-[var(--m-border-subtle)]" />

          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 px-[9px] pb-1 pt-1">
            {LINKS.map((link) => (
              <button key={link.key} type="button" role="menuitem" onClick={() => openLink(link.url)} className={LINK}>
                {t(`account.${link.key}`)}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={[name, t("account.menu"), updateReady && t("account.updateReady")].filter(Boolean).join(" · ")}
          title={updateReady ? t("account.updateReady") : name}
          className={`flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5 py-[5px] text-start outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--m-accent)]/50 ${
            open ? "bg-[var(--m-surface-3)]" : "hover:bg-[var(--m-surface-3)]"
          }`}
        >
          <span className="relative shrink-0">
            <ProfileAvatar avatar={userAvatar} name={name} size={24} />
            {updateReady && (
              <span aria-hidden className="absolute -end-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-[var(--m-surface)] bg-[var(--m-accent)]" />
            )}
          </span>
          <span className="truncate text-[13px] font-medium text-[var(--m-text)]">{name}</span>
        </button>
        <button
          type="button"
          onClick={() => { setOpen(false); onOpenSettings(); }}
          aria-label={t("common.settings")}
          title={t("common.settings")}
          className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-lg text-[var(--m-text-muted)] outline-none transition-colors hover:bg-[var(--m-surface-3)] hover:text-[var(--m-text)] focus-visible:ring-2 focus-visible:ring-[var(--m-accent)]/50"
        >
          <GearIcon className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
