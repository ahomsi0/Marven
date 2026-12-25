// Colours for code blocks in replies, using the editor's own language grammars
// (loaded the first time a block needs one). The colours are the `tok-*`
// classes in globals.css, so they follow the theme.

import type { Parser } from "@lezer/common";
import { classHighlighter, highlightCode } from "@lezer/highlight";

export interface CodeToken {
  text: string;
  /** `tok-…` classes, or "" for plain text. */
  cls: string;
}
export type Tokenizer = (code: string) => CodeToken[];

/** Longer blocks stay plain: they'd be coloured again on every word that arrives. */
export const MAX_COLOURED_CHARS = 30_000;

const js = (name: "javascriptLanguage" | "jsxLanguage" | "typescriptLanguage" | "tsxLanguage") => () =>
  import("@codemirror/lang-javascript").then((m) => m[name].parser);

const GRAMMARS: Record<string, () => Promise<Parser>> = {
  js: js("javascriptLanguage"),
  jsx: js("jsxLanguage"),
  ts: js("typescriptLanguage"),
  tsx: js("tsxLanguage"),
  python: () => import("@codemirror/lang-python").then((m) => m.pythonLanguage.parser),
  html: () => import("@codemirror/lang-html").then((m) => m.htmlLanguage.parser),
  css: () => import("@codemirror/lang-css").then((m) => m.cssLanguage.parser),
  json: () => import("@codemirror/lang-json").then((m) => m.jsonLanguage.parser),
  yaml: () => import("@codemirror/lang-yaml").then((m) => m.yamlLanguage.parser),
  rust: () => import("@codemirror/lang-rust").then((m) => m.rustLanguage.parser),
  java: () => import("@codemirror/lang-java").then((m) => m.javaLanguage.parser),
  cpp: () => import("@codemirror/lang-cpp").then((m) => m.cppLanguage.parser),
  php: () => import("@codemirror/lang-php").then((m) => m.phpLanguage.parser),
  sql: () => import("@codemirror/lang-sql").then((m) => m.StandardSQL.language.parser),
  xml: () => import("@codemirror/lang-xml").then((m) => m.xmlLanguage.parser),
};

const ALIASES: Record<string, string> = {
  javascript: "js", mjs: "js", cjs: "js", node: "js", typescript: "ts", mts: "ts", cts: "ts",
  py: "python", python3: "python", htm: "html", vue: "html", svelte: "html", scss: "css", less: "css",
  jsonc: "json", json5: "json", yml: "yaml", rs: "rust", c: "cpp", h: "cpp", hpp: "cpp", "c++": "cpp", cc: "cpp",
  postgresql: "sql", postgres: "sql", mysql: "sql", sqlite: "sql", svg: "xml",
  bash: "shell", sh: "shell", zsh: "shell", console: "shell", shellscript: "shell",
};

function tokenizer(parser: Parser): Tokenizer {
  return (code) => {
    const tokens: CodeToken[] = [];
    highlightCode(code, parser.parse(code), classHighlighter, (text, cls) => tokens.push({ text, cls }), () => tokens.push({ text: "\n", cls: "" }));
    return tokens;
  };
}

/** The editor has no shell grammar; comments, strings, variables and flags are enough to read a command by. */
const SHELL = /(^|\s)(#.*)|("(?:\\.|[^"\\])*"|'[^']*')|(\$\{[^}]*\}|\$\w+)|((?<=\s)--?[A-Za-z][\w-]*)/gm;
export const shellTokens: Tokenizer = (code) => {
  const tokens: CodeToken[] = [];
  let at = 0;
  for (const m of code.matchAll(SHELL)) {
    const cls = m[2] ? "tok-comment" : m[3] ? "tok-string" : m[4] ? "tok-propertyName" : "tok-keyword";
    const from = m.index + (m[1]?.length ?? 0);
    if (from > at) tokens.push({ text: code.slice(at, from), cls: "" });
    at = m.index + m[0].length;
    tokens.push({ text: code.slice(from, at), cls });
  }
  if (at < code.length) tokens.push({ text: code.slice(at), cls: "" });
  return tokens;
};

const loaded = new Map<string, Promise<Tokenizer | null>>();

/** How to colour a fence's language, or null when there's no grammar for it. */
export function loadTokenizer(language: string): Promise<Tokenizer | null> {
  const name = language.toLowerCase();
  const id = ALIASES[name] ?? name;
  if (id === "shell") return Promise.resolve(shellTokens);
  const grammar = Object.hasOwn(GRAMMARS, id) ? GRAMMARS[id] : null;
  if (!grammar) return Promise.resolve(null);
  if (!loaded.has(id)) {
    loaded.set(id, grammar().then(tokenizer).catch(() => {
      loaded.delete(id);
      return null;
    }));
  }
  return loaded.get(id)!;
}
