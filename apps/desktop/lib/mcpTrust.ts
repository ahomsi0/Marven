import { readPersistedSettingsNow } from "@/lib/serverSettings";
import type { MCPServer } from "@/types";

/**
 * Whether the user approved this exact command in the native trust dialog
 * (electron/main.js, mcp-trust). Skipped under plain `next dev`, which has no
 * Electron main process or settings file.
 */
export function commandIsTrusted(command: string): boolean {
  if (!process.env.MARVEN_API_TOKEN) return true;
  const list = readPersistedSettingsNow()?.trustedMcpCommands;
  return Array.isArray(list) && list.includes(command);
}

/** Why this server may not be started, or null if it may. Starting one runs its command through a shell. */
export function mcpStartRefusal(server: MCPServer): { error: string; needsTrust?: true } | null {
  // Checking `=== false` would let a caller simply omit the flag.
  if (server.trusted !== true) return { error: "MCP server is not trusted. Review and trust it before connecting." };
  if (!commandIsTrusted(server.command)) {
    return { needsTrust: true, error: "Confirm this MCP server in Marven's prompt before connecting." };
  }
  return null;
}
