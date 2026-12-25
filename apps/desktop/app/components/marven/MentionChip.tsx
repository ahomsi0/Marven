"use client";

import type { Mention } from "@/types";
import { useT } from "@/lib/i18n";
import { isolate, marked } from "./browser/isolate";
import { FileIcon, FolderIcon, SearchIcon, GlobeIcon } from "./Icons";

interface MentionChipProps {
  mention: Mention;
  onRemove: () => void;
}

function valueOf(m: Mention): string {
  switch (m.kind) {
    case "file":
    case "folder": return m.path;
    case "codebase": return m.query;
    // Trim protocol for readability.
    case "web": return m.url.replace(/^https?:\/\//, "");
  }
}

function IconFor({ kind }: { kind: Mention["kind"] }) {
  switch (kind) {
    case "file":     return <FileIcon />;
    case "folder":   return <FolderIcon />;
    case "codebase": return <SearchIcon />;
    case "web":      return <GlobeIcon />;
  }
}

export function MentionChip({ mention, onRemove }: MentionChipProps) {
  const { t } = useT();
  const value = valueOf(mention);
  const label = `panels.mention.${mention.kind}` as const;
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: "2px 8px",
        borderRadius: 3,
        fontSize: 12,
        background: "var(--m-surface, rgba(127,127,127,0.12))",
        border: "1px solid var(--m-border, rgba(127,127,127,0.25))",
        color: "var(--m-text, inherit)",
        maxWidth: 320,
      }}
      title={t(label, { value })}
    >
      <span aria-hidden style={{ display: "inline-flex" }}><IconFor kind={mention.kind} /></span>
      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {isolate(t(label, marked({ value })), { value })}
      </span>
      <button
        type="button"
        onClick={onRemove}
        aria-label={t("panels.mention.remove")}
        style={{
          marginLeft: 2,
          background: "none",
          border: "none",
          cursor: "pointer",
          padding: 0,
          fontSize: 14,
          lineHeight: 1,
          color: "inherit",
          opacity: 0.7,
        }}
      >
        ×
      </button>
    </span>
  );
}
