"use client";

import { isValidElement, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useT } from "@/lib/i18n";
import { copyText } from "@/lib/copyText";
import { MAX_COLOURED_CHARS, loadTokenizer, type Tokenizer } from "@/lib/highlightCode";

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return isValidElement<{ children?: ReactNode }>(node) ? textOf(node.props.children) : "";
}

/** A fenced code block in a reply (react-markdown's `pre`): its language, a copy button, and colours. */
export function CodeBlock({ children }: { children?: ReactNode }) {
  const { t } = useT();
  const className = isValidElement<{ className?: string }>(children) ? children.props.className ?? "" : "";
  const language = /language-(\S+)/.exec(className)?.[1] ?? "";
  const code = textOf(children).replace(/\n$/, "");

  const [colour, setColour] = useState<{ language: string; tokenize: Tokenizer | null } | null>(null);
  useEffect(() => {
    if (!language) return;
    let alive = true;
    void loadTokenizer(language).then((tokenize) => { if (alive) setColour({ language, tokenize }); });
    return () => { alive = false; };
  }, [language]);
  const tokenize = colour?.language === language ? colour.tokenize : null;
  const tokens = useMemo(
    () => (tokenize && code.length <= MAX_COLOURED_CHARS ? tokenize(code) : null),
    [tokenize, code],
  );

  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  async function copy() {
    if (!(await copyText(code))) return;
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div className="code-block">
      <div dir="ltr" className="flex items-center justify-between gap-2 border-b border-[var(--m-border-subtle)] py-1 pe-1.5 ps-3">
        <span className="truncate font-mono text-[12px] leading-5 text-[var(--m-text-faint)]">{language}</span>
        <button
          type="button"
          onClick={() => void copy()}
          aria-label={copied ? t("common.copied") : t("access.copyCode")}
          className="rounded-md px-2 text-[12px] leading-5 text-[var(--m-text-muted)] transition-colors hover:bg-[var(--m-surface-3)] hover:text-[var(--m-text)]"
        >
          {copied ? t("common.copied") : t("common.copy")}
        </button>
      </div>
      <pre tabIndex={0}>
        <code>{tokens ? tokens.map((tok, i) => (tok.cls ? <span key={i} className={tok.cls}>{tok.text}</span> : tok.text)) : code}</code>
      </pre>
    </div>
  );
}
