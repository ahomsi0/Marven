"use client";

import { useT } from "@/lib/i18n";
import { Group } from "./primitives";
import { pageClass } from "./styles";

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
    <div className={pageClass}>
      <Group title={tr("settings.commands.slash")}>
        <dl className="divide-y divide-[var(--m-border-subtle)]">
          {SLASH_REF.map((item) => (
            <div key={item.command} className="flex items-baseline gap-4 py-2.5">
              <dt dir="ltr" className="w-28 shrink-0 text-start font-mono text-ui text-[var(--m-text)]">{item.command}</dt>
              <dd className="text-ui text-[var(--m-text-muted)]">{tr(`settings.slash.${item.key}`)}</dd>
            </div>
          ))}
        </dl>
      </Group>

      <Group title={tr("settings.commands.natural")}>
        <div className="space-y-5">
          {NATURAL_LANGUAGE_SECTIONS.map((section) => (
            <div key={section.heading}>
              <h4 className="text-caption font-medium text-[var(--m-text-faint)]">{tr(`settings.nl.${section.heading}`)}</h4>
              <ul className="divide-y divide-[var(--m-border-subtle)]">
                {section.items.map((item) => (
                  <li key={item} dir="ltr" lang="en" className="py-2 text-start text-row text-[var(--m-text)] rtl:text-end">{item}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </Group>
    </div>
  );
}
