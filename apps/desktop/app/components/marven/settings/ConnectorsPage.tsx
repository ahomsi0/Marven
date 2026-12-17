"use client";

import { useEffect, useState } from "react";
import type { MCPServer } from "@/types";
import { useT } from "@/lib/i18n";

interface ConnectorsPageProps {
  mcpList: MCPServer[];
  // Stores the new list and saves it (setMcpList + onSaveMCPServers).
  onMcpListChange: (servers: MCPServer[]) => void;
}

export function ConnectorsPage({ mcpList, onMcpListChange }: ConnectorsPageProps) {
  const { t: tr } = useT();
  const [mcpStatuses, setMcpStatuses] = useState<
    Record<string, "connected" | "disconnected">
  >({});
  const [showAddMCP, setShowAddMCP] = useState(false);
  const [newMcpName, setNewMcpName] = useState("");
  const [newMcpCommand, setNewMcpCommand] = useState("");
  const [mcpError, setMcpError] = useState("");
  const [mcpLoading, setMcpLoading] = useState<string | null>(null);

  useEffect(() => {
    const fetchStatus = () => {
      fetch("/api/mcp")
        .then((r) => r.json())
        .then((data) => {
          if (data.status) setMcpStatuses(data.status);
        })
        .catch(() => {});
    };
    fetchStatus();
    const id = setInterval(fetchStatus, 10_000);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="space-y-2">
      {mcpList.length === 0 && (
        <p className="px-1 text-[12px] text-[var(--m-text-faint)]">
          {tr("settings.connectors.none")}
        </p>
      )}
      {mcpList.map((server) => (
        <div
          key={server.id}
          className="flex items-center gap-2 rounded-md border border-[var(--m-border-subtle)] bg-[var(--m-bg)] px-3 py-2"
        >
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{
              background:
                mcpStatuses[server.id] === "connected"
                  ? "#4caf50"
                  : "#555",
            }}
            title={mcpStatuses[server.id] ?? "unknown"}
          />
          <span className="text-[12px] text-[var(--m-text)] min-w-[80px]">
            {server.name}
          </span>
          <span className="flex-1 font-mono text-[10px] text-[var(--m-text-faint)] truncate">
            {server.command}
          </span>
          <button
            type="button"
            disabled={mcpLoading === server.id}
            onClick={async () => {
              setMcpLoading(server.id);
              try {
                await fetch("/api/mcp", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ action: "stop", server }),
                });
                const updated = mcpList.filter(
                  (s) => s.id !== server.id
                );
                onMcpListChange(updated);
              } finally {
                setMcpLoading(null);
              }
            }}
            className="text-[var(--m-text-faint)] hover:text-red-400 text-[12px] shrink-0 disabled:opacity-30"
          >
            ×
          </button>
        </div>
      ))}

      {!showAddMCP ? (
        <button
          type="button"
          onClick={() => setShowAddMCP(true)}
          className="mt-2 w-full rounded-md border border-dashed border-[var(--m-border)] py-2 text-[11px] text-[var(--m-text-faint)] hover:border-[var(--m-text-faint)] hover:text-[var(--m-text-muted)]"
        >
          {tr("settings.connectors.addServer")}
        </button>
      ) : (
        <div className="mt-2 rounded-md border border-[var(--m-border)] bg-[var(--m-bg)] p-3 space-y-2">
          <input
            value={newMcpName}
            onChange={(e) => setNewMcpName(e.target.value)}
            placeholder={tr("settings.connectors.namePlaceholder")}
            className="w-full rounded border border-[var(--m-border)] bg-[var(--m-surface)] px-2 py-1.5 text-[11px] text-[var(--m-text)] outline-none focus:border-[var(--m-text-faint)]"
          />
          <input
            value={newMcpCommand}
            onChange={(e) => setNewMcpCommand(e.target.value)}
            placeholder={tr("settings.connectors.commandPlaceholder")}
            className="w-full rounded border border-[var(--m-border)] bg-[var(--m-surface)] px-2 py-1.5 text-[11px] font-mono text-[var(--m-text)] outline-none focus:border-[var(--m-text-faint)]"
          />
          {mcpError && (
            <p className="text-[10px] text-red-400">{mcpError}</p>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setShowAddMCP(false);
                setNewMcpName("");
                setNewMcpCommand("");
                setMcpError("");
              }}
              className="text-[11px] text-[var(--m-text-faint)] hover:text-[var(--m-text-muted)] px-3 py-1"
            >
              {tr("settings.cancel")}
            </button>
            <button
              type="button"
              onClick={async () => {
                if (!newMcpName.trim()) {
                  setMcpError(tr("settings.connectors.nameRequired"));
                  return;
                }
                if (!newMcpCommand.trim()) {
                  setMcpError(tr("settings.connectors.commandRequired"));
                  return;
                }
                const newServer: MCPServer = {
                  id: `${Date.now()}-${Math.random()
                    .toString(36)
                    .slice(2)}`,
                  name: newMcpName.trim(),
                  command: newMcpCommand.trim(),
                  enabled: true,
                  trusted: true,
                };
                // The main process asks the user to confirm the command
                // in a native dialog; /api/mcp refuses it otherwise.
                const electronApi = (window as unknown as { marvenElectron?: { mcpTrust?: (c: string) => Promise<boolean> } }).marvenElectron;
                if (electronApi?.mcpTrust && !(await electronApi.mcpTrust(newServer.command))) {
                  setMcpError(tr("settings.connectors.failedConnect"));
                  return;
                }
                setMcpLoading(newServer.id);
                const res = await fetch("/api/mcp", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ action: "start", server: newServer }),
                });
                const data = await res.json();
                if (!data.ok) {
                  setMcpError(data.error ?? tr("settings.connectors.failedConnect"));
                  setMcpLoading(null);
                  return;
                }
                const updated = [...mcpList, newServer];
                onMcpListChange(updated);
                setMcpStatuses((s) => ({
                  ...s,
                  [newServer.id]: "connected",
                }));
                setShowAddMCP(false);
                setNewMcpName("");
                setNewMcpCommand("");
                setMcpError("");
                setMcpLoading(null);
              }}
              className="rounded border border-[#d19a66]/30 bg-[#d19a66]/10 px-3 py-1 text-[11px] text-[#d19a66] hover:bg-[#d19a66]/20"
            >
              {tr("settings.connectors.saveConnect")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
