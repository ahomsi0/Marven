import { useEffect, useState } from "react";
import type { CustomShortcut, MCPServer, PromptTemplate } from "@/types";
import { saveCustomShortcuts } from "@/lib/storage";

/** The user's custom shortcuts, MCP servers (connectors) and prompt templates, and saving them. */
export function useLibrarySettings() {
  // ─── Custom shortcuts ───────────────────────────────────────────────────────
  const [customShortcuts, setCustomShortcuts] = useState<CustomShortcut[]>([]);

  // ─── MCP servers ────────────────────────────────────────────────────────────
  const [mcpServers, setMcpServers] = useState<MCPServer[]>(() => {
    try { return JSON.parse(localStorage.getItem("marven_mcp_servers") ?? "[]"); }
    catch { return []; }
  });

  // Connectors don't outlive the app, so start them with it. Settings →
  // Connectors shows one that fails, and an agent run tries it again.
  useEffect(() => {
    for (const server of mcpServers) {
      if (!server.enabled || server.trusted !== true) continue;
      void fetch("/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "ensure", server }),
      }).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ─── Prompt templates ───────────────────────────────────────────────────────
  const [promptTemplates, setPromptTemplates] = useState<PromptTemplate[]>(() => {
    try { return JSON.parse(localStorage.getItem("marven_prompt_templates") ?? "[]"); }
    catch { return []; }
  });

  function handleSaveShortcuts(shortcuts: CustomShortcut[]) {
    setCustomShortcuts(shortcuts);
    saveCustomShortcuts(shortcuts);
  }

  function handleSaveMCPServers(servers: MCPServer[]) {
    setMcpServers(servers);
    localStorage.setItem("marven_mcp_servers", JSON.stringify(servers));
  }

  function handleSavePromptTemplates(templates: PromptTemplate[]) {
    setPromptTemplates(templates);
    localStorage.setItem("marven_prompt_templates", JSON.stringify(templates));
  }

  return {
    customShortcuts,
    setCustomShortcuts,
    mcpServers,
    setMcpServers,
    promptTemplates,
    setPromptTemplates,
    handleSaveShortcuts,
    handleSaveMCPServers,
    handleSavePromptTemplates,
  };
}
