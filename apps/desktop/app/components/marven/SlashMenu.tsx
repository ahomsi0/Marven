"use client";

import type { PromptTemplate } from "@/types";

export interface SlashCommand {
  command: string;
  description: string;
}

// The first entry runs on "/" + Enter, so /clear comes last.
export const SLASH_COMMANDS: SlashCommand[] = [
  { command: "/new", description: "Start a new conversation" },
  { command: "/shortcuts", description: "Open shortcuts manager" },
  { command: "/help", description: "Show commands & tips" },
  { command: "/voice", description: 'Toggle "Hey Marven" wake word' },
  { command: "/speech", description: "Toggle text-to-speech" },
  { command: "/briefing", description: "Morning briefing — time, weather & news" },
  { command: "/clear", description: "Clear current conversation" },
];

export const AGENT_SLASH_COMMANDS: SlashCommand[] = [
  { command: "/refresh", description: "Refresh workspace file list" },
  { command: "/help", description: "Show agent commands" },
  { command: "/clear", description: "Clear agent conversation" },
];

interface SlashMenuProps {
  query: string;
  activeIndex: number;
  commands?: SlashCommand[];
  promptTemplates?: PromptTemplate[];
  onSelect: (command: string) => void;
  onSetActive: (index: number) => void;
}

export function SlashMenu({
  query,
  activeIndex,
  commands = SLASH_COMMANDS,
  promptTemplates = [],
  onSelect,
  onSetActive,
}: SlashMenuProps) {
  const matchedBuiltins = commands.filter((c) =>
    c.command.slice(1).startsWith(query)
  );
  const matchedTemplates = promptTemplates.filter((t) =>
    t.trigger.startsWith(query)
  );

  const totalMatches = matchedBuiltins.length + matchedTemplates.length;
  if (totalMatches === 0) return null;

  return (
    <div className="absolute bottom-full left-0 right-0 mb-2 z-50 rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] shadow-2xl overflow-hidden">
      <ul>
        {matchedBuiltins.map((item, i) => (
          <li
            key={item.command}
            onMouseEnter={() => onSetActive(i)}
            onClick={() => onSelect(item.command)}
            className={`flex items-center gap-3 px-4 py-2.5 cursor-pointer transition-colors ${
              i === activeIndex ? "bg-[var(--m-surface-2)]" : "hover:bg-[var(--m-surface-2)]/60"
            }`}
          >
            <code className={`text-[13px] font-mono min-w-[100px] ${i === activeIndex ? "text-[var(--m-accent)]" : "text-[var(--m-text)]"}`}>
              {item.command}
            </code>
            <span className="text-[12px] text-[var(--m-text-faint)]">{item.description}</span>
          </li>
        ))}

        {matchedBuiltins.length > 0 && matchedTemplates.length > 0 && (
          <li className="px-4 py-1 border-t border-[var(--m-border-subtle)]">
            <span className="text-[12px] uppercase tracking-widest text-[var(--m-text-faint)]">Templates</span>
          </li>
        )}

        {matchedTemplates.map((tmpl, j) => {
          const globalIdx = matchedBuiltins.length + j;
          return (
            <li
              key={tmpl.id}
              onMouseEnter={() => onSetActive(globalIdx)}
              onClick={() => onSelect(`/template:${tmpl.trigger}`)}
              className={`flex items-center gap-3 px-4 py-2.5 cursor-pointer transition-colors ${
                globalIdx === activeIndex ? "bg-[var(--m-surface-2)]" : "hover:bg-[var(--m-surface-2)]/60"
              }`}
            >
              <code className={`text-[13px] font-mono min-w-[100px] ${globalIdx === activeIndex ? "text-[var(--m-accent)]" : "text-[var(--m-text)]"}`}>
                /{tmpl.trigger}
              </code>
              <span className="text-[12px] text-[var(--m-text-faint)]">
                {tmpl.label ?? tmpl.prompt.slice(0, 50)}
              </span>
            </li>
          );
        })}
      </ul>
      <div className="border-t border-[var(--m-border-subtle)] px-4 py-1.5 text-[12px] text-[var(--m-text-faint)] tracking-wide">
        ↑↓ navigate · Enter select · Esc cancel
      </div>
    </div>
  );
}
