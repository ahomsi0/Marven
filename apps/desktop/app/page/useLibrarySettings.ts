import { useEffect, useRef, useState } from "react";
import type { CustomShortcut, MCPServer, PromptTemplate } from "@/types";
import { saveCustomShortcuts } from "@/lib/storage";

/** A new list, or how to make it from the latest one (what Undo needs). */
export type Change<T> = T[] | ((latest: T[]) => T[]);

/** The latest list for changes made after the render that offered them. */
function useChange<T>(list: T[], store: (next: T[]) => void) {
  const latest = useRef(list);
  latest.current = list;
  return (change: Change<T>) => {
    latest.current = typeof change === "function" ? change(latest.current) : change;
    store(latest.current);
  };
}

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

  const handleSaveShortcuts = useChange(customShortcuts, (shortcuts) => {
    setCustomShortcuts(shortcuts);
    saveCustomShortcuts(shortcuts);
  });

  const handleSaveMCPServers = useChange(mcpServers, (servers) => {
    setMcpServers(servers);
    localStorage.setItem("marven_mcp_servers", JSON.stringify(servers));
  });

  const handleSavePromptTemplates = useChange(promptTemplates, (templates) => {
    setPromptTemplates(templates);
    localStorage.setItem("marven_prompt_templates", JSON.stringify(templates));
  });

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
