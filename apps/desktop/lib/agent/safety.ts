// "ask-before-command" used to be a fourth profile, but it asked about exactly
// the same things as "ask-before-write" (writes, commands, Git, MCP). Saved
// settings that still say it are read as "ask-before-write".
export type AgentSafetyProfile = "read-only" | "ask-before-write" | "trusted";

export const DEFAULT_AGENT_SAFETY_PROFILE: AgentSafetyProfile = "ask-before-write";

export function normalizeAgentSafetyProfile(value: unknown): AgentSafetyProfile {
  if (value === "ask-before-command") return "ask-before-write";
  return value === "read-only" || value === "ask-before-write" || value === "trusted"
    ? value
    : DEFAULT_AGENT_SAFETY_PROFILE;
}
