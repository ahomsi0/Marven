"use client";

import { useState } from "react";
import { Icon } from "./Icons";
import { MarvenLogo } from "./MarvenLogo";
import { Trans } from "react-i18next";
import { useT } from "@/lib/i18n";

interface WorkspaceLandingProps {
  recentWorkspaces: string[];
  onOpenFolder: () => void;
  onSelectRecent: (path: string) => void;
  onOpenSettings: () => void;
}

const BUTTON = "inline-flex h-9 items-center gap-2 rounded-md px-3.5 text-ui font-medium transition duration-150 disabled:cursor-not-allowed disabled:opacity-40";
const MAIN = "bg-[var(--m-accent)] text-[var(--m-bg)] enabled:hover:opacity-90 enabled:active:opacity-80";
const SECOND = "bg-[var(--m-surface-2)] text-[var(--m-text)] hover:bg-[var(--m-surface-3)]";

function homeRelative(absPath: string): { name: string; parent: string } {
  const segments = absPath.split("/").filter(Boolean);
  const name = segments[segments.length - 1] ?? absPath;
  // Show parent path with ~ shorthand (best-effort, client doesn't know $HOME)
  const parentSegments = segments.slice(0, -1);
  // Heuristic: if path starts with /Users/<x>, replace /Users/<x> with ~
  let parent = "/" + parentSegments.join("/");
  if (segments[0] === "Users" && segments.length >= 2) {
    parent = "~/" + segments.slice(2, -1).join("/");
  }
  return { name, parent };
}

export function WorkspaceLanding({
  recentWorkspaces,
  onOpenFolder,
  onSelectRecent,
  onOpenSettings,
}: WorkspaceLandingProps) {
  const { t } = useT();
  const [showCloneForm, setShowCloneForm] = useState(false);
  const [cloneUrl, setCloneUrl] = useState("");
  const [cloning, setCloning] = useState(false);
  const [cloneError, setCloneError] = useState<string | null>(null);
  const [expandedRecents, setExpandedRecents] = useState(false);

  async function handleClone() {
    const url = cloneUrl.trim();
    if (!url) return;
    setCloning(true);
    setCloneError(null);
    try {
      const res = await fetch("/api/workspace/clone", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const data = await res.json();
      if (!res.ok || !data.path) {
        setCloneError(data.error ?? t("landing.cloneFailed"));
        return;
      }
      setShowCloneForm(false);
      setCloneUrl("");
      onSelectRecent(data.path);
    } catch (err) {
      setCloneError(err instanceof Error ? err.message : String(err));
    } finally {
      setCloning(false);
    }
  }

  const displayedRecents = expandedRecents ? recentWorkspaces : recentWorkspaces.slice(0, 5);

  const closeCloneForm = () => { setShowCloneForm(false); setCloneUrl(""); setCloneError(null); };

  return (
    <div className="h-full min-h-0 flex-1 overflow-y-auto bg-[var(--m-bg)] px-8">
      <div className="mx-auto flex min-h-full w-full max-w-[640px] flex-col justify-center py-12">
        <MarvenLogo size={44} decorative className="-ms-1.5" />
        <h1 className="mt-5 text-display font-semibold ltr:tracking-tight text-[var(--m-text)]">{t("landing.title")}</h1>
        <p className="mt-1.5 text-body text-[var(--m-text-muted)]">{t("landing.hint")}</p>

        <div className="mt-6 flex flex-wrap gap-2">
          <button type="button" onClick={onOpenFolder} className={`${BUTTON} ${MAIN}`}>
            <Icon name="folder-open" />
            {t("landing.openProject")}
          </button>
          <button type="button" onClick={() => { setShowCloneForm(true); setCloneError(null); }} className={`${BUTTON} ${SECOND}`}>
            <Icon name="git-branch" className="text-[var(--m-text-muted)]" />
            {t("landing.cloneRepo")}
          </button>
          <button type="button" onClick={onOpenSettings} className={`${BUTTON} ${SECOND}`}>
            <Icon name="gear-six" className="text-[var(--m-text-muted)]" />
            {t("common.settings")}
          </button>
        </div>

        {showCloneForm && (
          <div className="mt-4 rounded-xl bg-[var(--m-surface-2)] p-4">
            <h2 className="mb-2.5 text-ui font-medium text-[var(--m-text)]">{t("landing.cloneRepository")}</h2>
            <div className="flex flex-wrap gap-2">
              <input
                autoFocus
                type="text"
                dir="ltr"
                aria-label={t("landing.cloneRepository")}
                value={cloneUrl}
                onChange={(e) => { setCloneUrl(e.target.value); setCloneError(null); }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") { e.preventDefault(); handleClone(); }
                  if (e.key === "Escape") closeCloneForm();
                }}
                placeholder="https://github.com/user/repo.git"
                disabled={cloning}
                className="h-9 min-w-[200px] flex-1 rounded-md border border-[var(--m-border)] bg-[var(--m-bg)] px-3 font-mono text-ui text-[var(--m-text)] outline-none transition-colors duration-150 placeholder:text-[var(--m-text-faint)] focus:border-[var(--m-accent)] disabled:opacity-50"
              />
              <button type="button" onClick={closeCloneForm} disabled={cloning} className={`${BUTTON} bg-[var(--m-surface-3)] text-[var(--m-text)] hover:bg-[var(--m-border)]`}>
                {t("common.cancel")}
              </button>
              <button type="button" onClick={handleClone} disabled={cloning || !cloneUrl.trim()} className={`${BUTTON} ${MAIN}`}>
                {cloning ? t("landing.cloning") : t("landing.clone")}
              </button>
            </div>
            {cloneError && (
              <p dir="auto" className="mt-2 text-ui text-[var(--m-danger)] [overflow-wrap:anywhere]">{cloneError}</p>
            )}
            <p className="mt-2 text-caption text-[var(--m-text-muted)]">
              <Trans
                i18nKey="landing.clonesInto"
                components={{ code: <code className="font-mono" dir="ltr" /> }}
              />
            </p>
          </div>
        )}

        <div className="mt-10 flex min-h-7 items-center justify-between gap-4">
          <h2 className="text-caption font-medium text-[var(--m-text-faint)]">{t("landing.recentProjects")}</h2>
          {recentWorkspaces.length > 5 && (
            <button
              type="button"
              onClick={() => setExpandedRecents((v) => !v)}
              className="-me-2 h-7 rounded-md px-2 text-caption text-[var(--m-link)] transition-colors duration-150 hover:bg-[var(--m-surface-2)]"
            >
              {expandedRecents ? t("landing.showLess") : t("landing.viewAll", { count: recentWorkspaces.length })}
            </button>
          )}
        </div>
        {recentWorkspaces.length === 0 ? (
          <p className="mt-1 text-ui text-[var(--m-text-muted)]">{t("landing.noRecent")}</p>
        ) : (
          <ul className="-mx-2.5 mt-1 flex flex-col">
            {displayedRecents.map((p) => {
              const { name, parent } = homeRelative(p);
              return (
                <li key={p}>
                  <button
                    type="button"
                    onClick={() => onSelectRecent(p)}
                    title={p}
                    className="group flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-start transition-colors duration-150 hover:bg-[var(--m-surface-2)] active:bg-[var(--m-surface-3)]"
                  >
                    <Icon name="folder" className="text-[var(--m-text-muted)] group-hover:text-[var(--m-text)]" />
                    <span className="max-w-[60%] shrink-0 truncate text-row text-[var(--m-text)]"><bdi>{name}</bdi></span>
                    <span className="min-w-0 flex-1 truncate text-end text-caption text-[var(--m-text-faint)]"><bdi>{parent}</bdi></span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
