"use client";

// Mini Me's preview panel, docked beside his speech bubble: a toolbar and the
// project, served on 127.0.0.1 by Marven (electron/projectServer.js), in a
// sandboxed frame that reloads whenever Mini Me writes a file.

import { useEffect, useMemo, useState } from "react";
import { useT } from "@/lib/i18n";
import { IconButton } from "@/app/components/marven/IconButton";

interface PreviewBridge {
  onReload(cb: (state: { hasIndex?: unknown } | null) => void): () => void;
  openInBrowser(): void;
  openFolder(): void;
  openInMarven(): void;
  close(): void;
}

const LOOPBACK_ROOT = /^http:\/\/(?:127\.0\.0\.1|localhost):\d{1,5}\/$/;

export default function PreviewPage() {
  const { t } = useT();
  const bridge = useMemo(
    () => (typeof window === "undefined" ? null : ((window as unknown as { marvenPreview?: PreviewBridge }).marvenPreview ?? null)),
    [],
  );
  const [state, setState] = useState<{ url: string; name: string; hasIndex: boolean } | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const url = q.get("u") ?? "";
    if (!LOOPBACK_ROOT.test(url)) return;
    setState({ url, name: (q.get("n") ?? "").slice(0, 80), hasIndex: q.get("ready") === "1" });
  }, []);

  useEffect(() => {
    document.documentElement.style.background = "transparent";
    document.body.style.background = "transparent";
  }, []);

  useEffect(() => {
    if (!bridge) return;
    return bridge.onReload((s) => {
      const hasIndex = s && typeof s.hasIndex === "boolean" ? s.hasIndex : undefined;
      setState((prev) => (prev && hasIndex !== undefined ? { ...prev, hasIndex } : prev));
      setNonce((n) => n + 1);
    });
  }, [bridge]);

  const host = state ? state.url.replace(/^http:\/\//, "").replace(/\/$/, "") : "";

  return (
    <main className="h-screen w-screen select-none overflow-hidden">
      <style>{`html,body{background:transparent!important;overflow:hidden}`}</style>
      <div className="flex h-full flex-col overflow-hidden rounded-xl border border-[var(--m-border)] bg-[var(--m-bg)] text-[var(--m-text)]">
      <div className="flex h-10 shrink-0 items-center gap-0.5 border-b border-[var(--m-border-subtle)] px-1.5 text-ui">
        <IconButton icon="x" label={t("companion.preview.close")} onClick={() => bridge?.close()} />
        <IconButton icon="arrow-clockwise" turns label={t("companion.preview.reload")} onClick={() => setNonce((n) => n + 1)} />
        <div className="mx-1 flex h-7 min-w-0 flex-1 items-center gap-2 rounded-md bg-[var(--m-surface-2)] px-2.5">
          <span className="min-w-0 truncate text-[var(--m-text)]">{state?.name}</span>
          {host && <span className="shrink-0 text-caption text-[var(--m-text-muted)]">{host}</span>}
        </div>
        <IconButton icon="arrow-square-out" label={t("companion.preview.openInBrowser")} onClick={() => bridge?.openInBrowser()} />
        <IconButton icon="sidebar-simple" iconClassName="rtl:-scale-x-100" label={t("companion.preview.openInMarven")} onClick={() => bridge?.openInMarven()} />
        <IconButton icon="folder-open" label={t("companion.preview.openFolder")} onClick={() => bridge?.openFolder()} />
      </div>
      {!state ? (
        <p className="m-auto px-4 text-center text-ui text-[var(--m-text-muted)]">{t("companion.preview.invalid")}</p>
      ) : state.hasIndex ? (
        <iframe
          key={nonce}
          src={state.url}
          title={state.name || "Preview"}
          sandbox="allow-scripts allow-forms"
          className="min-h-0 flex-1 border-0 bg-white"
        />
      ) : (
        <div className="m-auto flex items-center gap-2 px-4 text-ui text-[var(--m-text-muted)]">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--m-accent)]" />
          {t("companion.preview.waiting")}
        </div>
      )}
      </div>
    </main>
  );
}
