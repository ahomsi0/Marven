type MemoryScope = "global" | "project" | "conversation";

export function buildScopedMemoryBlock(scopes: Record<MemoryScope, string[]>): string {
  const sections: string[] = [];
  if (scopes.global.length > 0) {
    sections.push(`Global memory:\n${scopes.global.map((m) => `- ${m}`).join("\n")}`);
  }
  if (scopes.project.length > 0) {
    sections.push(`Project memory:\n${scopes.project.map((m) => `- ${m}`).join("\n")}`);
  }
  if (scopes.conversation.length > 0) {
    sections.push(`Conversation memory:\n${scopes.conversation.map((m) => `- ${m}`).join("\n")}`);
  }
  return sections.join("\n\n");
}

const REMEMBER_RE = /^(?:please\s+)?(?:remember|don['\u2019]t forget)(?:\s+that\s+|\s*:\s*)(\S[^\n]*)([\s\S]*)$/i;

/**
 * "remember that I like tea" → I like tea. Needs "that" or a colon: "remember
 * the login bug? Fix it on Safari too" is a request, not a memory. With more
 * than one sentence only the first is the memory, and `more` says the message
 * goes on ("remember that I use tabs. Now format this file").
 */
export function parseRememberCommand(text: string): { memory: string; more: boolean } | null {
  const match = text.trim().match(REMEMBER_RE);
  if (!match) return null;
  const line = match[1].trim();
  const end = line.search(/\w{3}[.!]\s+\S/);
  const memory = end < 0 ? line : line.slice(0, end + 3);
  if (memory.includes("?")) return null;
  return { memory, more: end >= 0 || match[2].trim().length > 0 };
}
