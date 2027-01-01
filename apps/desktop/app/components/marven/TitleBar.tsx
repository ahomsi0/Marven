"use client";

import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n";
import { Icon } from "./Icons";
import { IconButton } from "./IconButton";

const WINDOW_BUTTON =
  "flex h-full w-11 items-center justify-center text-[var(--m-text-muted)] transition-colors duration-150 focus-visible:-outline-offset-2";
const QUIET = "hover:bg-[var(--m-surface-3)] hover:text-[var(--m-text)] active:bg-[var(--m-border)]";

/** `sidebar`: its open/close button, which stays in the same place either way. */
export function TitleBar({ sidebar }: { sidebar?: { open: boolean; toggle: () => void } }) {
  const { t } = useT();
  // Null until known; "browser" without Electron.
  const [platform, setPlatform] = useState<string | null>(null);

  useEffect(() => {
    const el = (window as unknown as { marvenElectron?: { platform?: string } }).marvenElectron;
    setPlatform(el ? el.platform ?? "" : "browser");
  }, []);

  // macOS keeps its window buttons the same size when the page is zoomed out.
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    const read = () => setZoom(Math.min(1, window.outerWidth / window.innerWidth || 1));
    read();
    window.addEventListener("resize", read);
    return () => window.removeEventListener("resize", read);
  }, []);

  const isElectron = platform !== null && platform !== "browser";
  // Only macOS draws its own buttons on a window without a frame.
  const drawsButtons = isElectron && platform !== "darwin";

  if (!isElectron && !sidebar) return null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const electron = isElectron ? (window as any).marvenElectron : null;

  // No colour of its own: the page shows through, and the sidebar's over the sidebar.
  return (
    <div
      className="relative flex h-9 w-full shrink-0 items-center"
      style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
    >
      {/* Beside the window buttons, clear of them: macOS has them at the left (at
          the right when the Mac itself is in Arabic), Windows and Linux at the right. */}
      {sidebar && platform !== null && (
        <div
          className={`absolute z-10 flex ${platform === "darwin" ? "" : drawsButtons ? "start-2 rtl:start-36" : "start-2"}`}
          style={{ WebkitAppRegion: "no-drag", ...(platform === "darwin" ? { insetInlineStart: 80 / zoom } : {}) } as React.CSSProperties}
        >
          <IconButton
            icon="sidebar-simple"
            label={t(sidebar.open ? "sidebar.closeSidebar" : "sidebar.openSidebar")}
            onClick={sidebar.toggle}
            iconClassName="rtl:-scale-x-100"
          />
        </div>
      )}
      {/* Window buttons on Windows and Linux, at the right, above the sidebar's
          colour strip (in Arabic the sidebar is on their side) */}
      {drawsButtons && (
        <div
          className="relative z-10 ml-auto flex h-full"
          style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
        >
          {/* Minimize */}
          <button
            type="button"
            onClick={() => electron.minimize()}
            className={`${WINDOW_BUTTON} ${QUIET}`}
            aria-label={t("window.minimize")}
          >
            <Icon name="minus" className="h-3.5 w-3.5" />
          </button>

          {/* Maximize: "stop" is the plain square */}
          <button
            type="button"
            onClick={() => electron.maximize()}
            className={`${WINDOW_BUTTON} ${QUIET}`}
            aria-label={t("window.maximize")}
          >
            <Icon name="stop" className="h-3.5 w-3.5" />
          </button>

          {/* Close */}
          <button
            type="button"
            onClick={() => electron.close()}
            className={`${WINDOW_BUTTON} hover:bg-red-600 hover:text-white`}
            aria-label={t("window.close")}
          >
            <Icon name="x" className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
