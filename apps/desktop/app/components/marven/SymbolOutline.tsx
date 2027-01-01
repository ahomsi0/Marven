"use client";

import { useMemo } from "react";
import { useT } from "@/lib/i18n";

interface Symbol {
  name: string;
  kind: "function" | "class" | "component" | "const" | "interface" | "type";
  line: number; // 1-based
}

function extractSymbols(content: string, ext: string): Symbol[] {
  const lines = content.split("\n");
  const symbols: Symbol[] = [];
  const lower = ext.toLowerCase().replace(/^\./, "");

  const isTS = ["ts", "tsx", "js", "jsx"].includes(lower);
  const isPy = lower === "py";

  lines.forEach((line, i) => {
    const lineNum = i + 1;
    const trimmed = line.trim();
    if (!trimmed) return;

    if (isTS) {
      // Function declarations: function name(
      let m = trimmed.match(/^(?:export\s+)?(?:async\s+)?function\s+([A-Z_a-z]\w*)\s*[(<]/);
      if (m) { symbols.push({ name: m[1], kind: /^[A-Z]/.test(m[1]) ? "component" : "function", line: lineNum }); return; }
      // Arrow functions / const: const name = (
      m = trimmed.match(/^(?:export\s+)?(?:const|let|var)\s+([A-Z_a-z]\w*)\s*=\s*(?:async\s*)?\(/);
      if (m) { symbols.push({ name: m[1], kind: /^[A-Z]/.test(m[1]) ? "component" : "const", line: lineNum }); return; }
      // Class declarations
      m = trimmed.match(/^(?:export\s+)?(?:abstract\s+)?class\s+([A-Z_a-z]\w*)/);
      if (m) { symbols.push({ name: m[1], kind: "class", line: lineNum }); return; }
      // Interface declarations
      m = trimmed.match(/^(?:export\s+)?interface\s+([A-Z_a-z]\w*)/);
      if (m) { symbols.push({ name: m[1], kind: "interface", line: lineNum }); return; }
      // Type aliases
      m = trimmed.match(/^(?:export\s+)?type\s+([A-Z_a-z]\w*)\s*=/);
      if (m) { symbols.push({ name: m[1], kind: "type", line: lineNum }); return; }
    }

    if (isPy) {
      let m = trimmed.match(/^(?:async\s+)?def\s+([A-Z_a-z]\w*)\s*\(/);
      if (m) { symbols.push({ name: m[1], kind: "function", line: lineNum }); return; }
      m = trimmed.match(/^class\s+([A-Z_a-z]\w*)/);
      if (m) { symbols.push({ name: m[1], kind: "class", line: lineNum }); return; }
    }
  });

  return symbols;
}

const KIND_COLORS: Record<Symbol["kind"], string> = {
  function:  "text-[var(--m-cloud)]",
  component: "text-[var(--m-cloud)]",
  class:     "text-[var(--m-warn)]",
  interface: "text-[var(--m-violet)]",
  type:      "text-[var(--m-success)]",
  const:     "text-[var(--m-text-faint)]",
};

const KIND_ICON: Record<Symbol["kind"], string> = {
  function:  "ƒ",
  component: "◈",
  class:     "C",
  interface: "I",
  type:      "T",
  const:     "v",
};

interface SymbolOutlineProps {
  content: string;
  filePath: string;
  onJumpToLine: (line: number) => void;
}

export function SymbolOutline({ content, filePath, onJumpToLine }: SymbolOutlineProps) {
  const { t } = useT();
  const ext = filePath.split(".").pop() ?? "";
  const symbols = useMemo(() => extractSymbols(content, ext), [content, ext]);

  if (symbols.length === 0) {
    return (
      <div className="px-3 py-2 text-ui text-[var(--m-text-muted)]">{t("panels.outline.none")}</div>
    );
  }

  return (
    <div className="flex flex-col overflow-y-auto px-1 pb-1">
      {symbols.map((sym, i) => (
        <button
          key={`${sym.name}-${sym.line}-${i}`}
          type="button"
          onClick={() => onJumpToLine(sym.line)}
          className="flex h-7 shrink-0 items-center gap-2 rounded-md px-2 text-start text-ui transition-colors hover:bg-[var(--m-surface-2)]"
        >
          <span className={`w-3 shrink-0 text-center font-mono text-caption ${KIND_COLORS[sym.kind]}`}>
            {KIND_ICON[sym.kind]}
          </span>
          <span className="truncate text-[var(--m-text)]">{sym.name}</span>
          <span className="ms-auto shrink-0 text-caption tabular-nums text-[var(--m-text-faint)]">{sym.line}</span>
        </button>
      ))}
    </div>
  );
}
