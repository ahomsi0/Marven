"use client";

// Renders an image file inside the editor's tab content area. The image is
// fetched through /api/workspace/files/raw which streams bytes with the
// correct Content-Type so the browser renders it natively (no need to
// base64-encode through the JSON pipe).

import { useEffect, useState } from "react";
import i18n from "@/lib/i18n";

interface ImagePreviewProps {
  path: string;
  name: string;
  workspaceRoot?: string | null;
}

export function ImagePreview({ path, name, workspaceRoot }: ImagePreviewProps) {
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const src = `/api/workspace/files/raw?path=${encodeURIComponent(path)}${
    workspaceRoot ? `&root=${encodeURIComponent(workspaceRoot)}` : ""
  }`;

  // Re-key on path so the <img> remounts when the user switches tabs to a
  // different image. Otherwise the previous image flashes momentarily.
  useEffect(() => {
    setDims(null);
    setError(null);
  }, [path]);

  return (
    <div className="flex h-full w-full flex-col bg-[var(--m-bg)]">
      <div className="flex shrink-0 items-center gap-3 border-b border-[var(--m-border-subtle)] px-3 py-1.5 text-caption text-[var(--m-text-faint)]">
        <span className="truncate text-[var(--m-text-muted)]">{name}</span>
        {dims && <span dir="ltr" className="shrink-0 tabular-nums">{dims.w} × {dims.h}px</span>}
      </div>
      <div className="flex flex-1 items-center justify-center overflow-auto p-4">
        {error ? (
          <p className="text-ui text-[var(--m-danger)]">{error}</p>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={path}
            src={src}
            alt={name}
            className="max-h-full max-w-full"
            style={{ imageRendering: "auto" }}
            onLoad={(e) => {
              const img = e.currentTarget;
              setDims({ w: img.naturalWidth, h: img.naturalHeight });
            }}
            onError={() => setError(i18n.t("panels.image.loadFailed"))}
          />
        )}
      </div>
    </div>
  );
}
