"use client";

import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n";
import { Icon } from "./Icons";

const WINDOW_BUTTON =
  "flex h-full w-11 items-center justify-center text-[var(--m-text-muted)] transition-colors duration-150 focus-visible:-outline-offset-2";
const QUIET = "hover:bg-[var(--m-surface-3)] hover:text-[var(--m-text)] active:bg-[var(--m-border)]";

export function TitleBar() {
  const { t } = useT();
  const [isElectron, setIsElectron] = useState(false);
  // Only macOS draws its own buttons on a window without a frame.
  const [drawsButtons, setDrawsButtons] = useState(false);

  useEffect(() => {
    const el = (window as unknown as { marvenElectron?: { platform?: string } }).marvenElectron;
    if (!el) return;
    setIsElectron(true);
    setDrawsButtons(el.platform !== "darwin");
  }, []);

  if (!isElectron) return null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const electron = (window as any).marvenElectron;

  // No colour of its own: the page shows through, and the sidebar's over the sidebar.
  return (
    <div
      className="relative flex h-9 w-full shrink-0 items-center"
      style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
    >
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
