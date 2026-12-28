"use client";

import { memo, useMemo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { CodeBlock } from "./CodeBlock";

const PLUGINS = [remarkGfm];

// Some models put thin or narrow spaces around file names. Marven's font draws
// them so tight that the words look stuck together.
const THIN_SPACES = /[\u2004-\u200a\u202f]/g;

/**
 * A reply's markdown, in chat and in the agent: links open in the chosen browser,
 * code blocks can be copied. Only drawn again when its own text changes: reading
 * the markdown of every earlier reply on each piece of a new one slowed long chats.
 */
export const ReplyMarkdown = memo(function ReplyMarkdown({ children, preferredBrowser }: { children: string; preferredBrowser: string }) {
  // Kept between renders: a new component each time would remount every link and code block while a reply streams.
  const components = useMemo<Components>(() => ({
    pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
    a: ({ href, children }) => (
      <a
        href={href}
        onClick={(e) => {
          e.preventDefault();
          if (!href?.trim()) return;
          let target = href.trim();
          try {
            target = new URL(target, window.location.href).href;
          } catch {
            return;
          }
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const electron = (window as any).marvenElectron;
          if (electron?.openExternal) {
            void electron.openExternal(target, preferredBrowser).catch(() => {});
          } else {
            window.open(target, "_blank", "noopener,noreferrer");
          }
        }}
        className="underline decoration-[var(--m-accent)]/40 underline-offset-2 hover:decoration-[var(--m-accent)] cursor-pointer"
      >
        {children}
      </a>
    ),
  }), [preferredBrowser]);
  return <ReactMarkdown remarkPlugins={PLUGINS} components={components}>{children.replace(THIN_SPACES, " ")}</ReactMarkdown>;
});
