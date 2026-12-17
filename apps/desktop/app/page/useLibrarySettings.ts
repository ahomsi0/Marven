import { useState } from "react";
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
