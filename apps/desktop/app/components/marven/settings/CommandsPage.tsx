"use client";

import { useT } from "@/lib/i18n";

const SLASH_REF = [
  { command: "/clear", key: "clear" },
  { command: "/new", key: "new" },
  { command: "/shortcuts", key: "shortcuts" },
  { command: "/help", key: "help" },
  { command: "/voice", key: "voice" },
  { command: "/speech", key: "speech" },
] as const;

const NATURAL_LANGUAGE_SECTIONS = [
  {
    heading: "web" as const,
    items: [
      "open youtube",
      "open github",
      "google search for ...",
      "any URL (e.g. https://example.com)",
    ],
  },
  {
    heading: "apps" as const,
    items: [
      "open Chrome",
      "open Terminal",
      "open Spotify",
      "open [any app name]",
    ],
  },
  {
    heading: "system" as const,
    items: [
      "what's the time",
      "today's date",
      "take a screenshot",
      "lock the screen",
      "open my downloads",
    ],
  },
  {
    heading: "clipboard" as const,
    items: [
      "what's in my clipboard",
      "summarize clipboard",
      "fix my grammar",
    ],
  },
  {
    heading: "timers" as const,
    items: ["set a timer for 5 minutes", "timer 30 seconds"],
  },
];


export function CommandsPage() {
  const { t: tr } = useT();

  return (
    <div className="space-y-6">
      <div>
        <h3 className="mb-2.5 font-mono text-[12px] tracking-[0.2em] text-[var(--m-text-faint)] uppercase">
          {tr("settings.commands.slash")}
        </h3>
        <div className="rounded-lg border border-[var(--m-border-subtle)] overflow-hidden">
          {SLASH_REF.map((item, i) => (
            <div
              key={item.command}
              className={`flex items-center gap-3 px-4 py-2.5 ${
                i < SLASH_REF.length - 1 ? "border-b border-[var(--m-border-subtle)]" : ""
              }`}
            >
              <code dir="ltr" className="min-w-[100px] text-start font-mono text-[12px] text-[var(--m-accent)]">
                {item.command}
              </code>
              <span className="text-[12px] text-[var(--m-text-muted)]">
                {tr(`settings.slash.${item.key}`)}
              </span>
            </div>
          ))}
        </div>
      </div>

      <div>
        <h3 className="mb-2.5 font-mono text-[12px] tracking-[0.2em] text-[var(--m-text-faint)] uppercase">
          {tr("settings.commands.natural")}
        </h3>
        <div className="space-y-3">
          {NATURAL_LANGUAGE_SECTIONS.map((section) => (
            <div key={section.heading}>
              <p className="mb-1.5 font-mono text-[12px] tracking-[0.15em] text-[var(--m-text-faint)] uppercase">
                {tr(`settings.nl.${section.heading}`)}
              </p>
              <div className="rounded-lg border border-[var(--m-border-subtle)] overflow-hidden">
                {section.items.map((item, i) => (
                  <div
                    key={item}
                    className={`px-4 py-2 ${
                      i < section.items.length - 1
                        ? "border-b border-[var(--m-border-subtle)]"
                        : ""
                    }`}
                  >
                    <code dir="ltr" lang="en" className="font-mono text-[12px] text-[var(--m-text-muted)]">
                      {item}
                    </code>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
