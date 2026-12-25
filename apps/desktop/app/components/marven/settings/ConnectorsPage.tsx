"use client";

import { useEffect, useState } from "react";
import type { Change } from "@/app/page/useLibrarySettings";
import { useKept } from "@/hooks/useKept";
import { putBack, showUndo } from "@/lib/notices";
import type { MCPServer } from "@/types";
import { useT } from "@/lib/i18n";

interface ConnectorsPageProps {
  mcpList: MCPServer[];
  onMcpListChange: (change: Change<MCPServer>) => void;
}

export function ConnectorsPage({ mcpList, onMcpListChange }: ConnectorsPageProps) {
  const { t: tr } = useT();
  const [mcpStatuses, setMcpStatuses] = useState<
    Record<string, "connected" | "connecting">
  >({});
  // Null while the form is closed. Kept when Settings closes.
  const [form, setForm, closeForm] = useKept<{ name: string; command: string } | null>("settings:new-connector", null);
  const [mcpError, setMcpError] = useState("");
  const [mcpLoading, setMcpLoading] = useState<string | null>(null);

  const [errors, setErrors] = useState<Record<string, string>>({});

  async function refresh() {
    const data = await fetch("/api/mcp").then((r) => r.json()).catch(() => null);
    if (!data?.status) return;
    setMcpStatuses(data.status);
    setErrors(data.errors ?? {});
  }

  useEffect(() => {
    void refresh();
    const id = setInterval(() => void refresh(), 5_000);
    return () => clearInterval(id);
  }, []);

  // The main process asks the user to confirm the command in a native dialog;
  // /api/mcp refuses it otherwise. One already approved isn't asked about again.
  async function connect(server: MCPServer): Promise<string | null> {
    const electronApi = (window as unknown as { marvenElectron?: { mcpTrust?: (c: string) => Promise<boolean> } }).marvenElectron;
    if (electronApi?.mcpTrust && !(await electronApi.mcpTrust(server.command))) return tr("settings.connectors.failedConnect");
    try {
      const res = await fetch("/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "restart", server: { ...server, trusted: true } }),
      });
      const data = await res.json();
      return data.ok ? null : (data.error ?? tr("settings.connectors.failedConnect"));
    } catch {
      return tr("settings.connectors.failedConnect");
    }
  }

  async function reconnect(server: MCPServer) {
    setMcpLoading(server.id);
    const error = await connect(server);
    // Connectors restored from a backup are off until connected here.
    if (!error && (!server.enabled || !server.trusted)) {
      onMcpListChange((latest) => latest.map((s) => (s.id === server.id ? { ...s, enabled: true, trusted: true } : s)));
    }
    await refresh();
    if (error) setErrors((e) => ({ ...e, [server.id]: error }));
    setMcpLoading(null);
  }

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
            aria-hidden="true"
            className={`h-2 w-2 shrink-0 rounded-full ${mcpStatuses[server.id] === "connected" ? "bg-[var(--m-success)]" : "bg-[var(--m-text-faint)]"}`}
          />
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline gap-2">
              <span className="text-[12px] text-[var(--m-text)]">{server.name}</span>
              <span role="status" className="text-[12px] text-[var(--m-text-muted)]">
                {mcpLoading === server.id || mcpStatuses[server.id] === "connecting"
                  ? tr("settings.connectors.connecting")
                  : mcpStatuses[server.id] === "connected"
                  ? tr("settings.connectors.connected")
                  : tr("settings.connectors.notConnected")}
              </span>
            </span>
            <span dir="ltr" className="block truncate font-mono text-[12px] text-[var(--m-text-faint)]">{server.command}</span>
            {errors[server.id] && mcpStatuses[server.id] !== "connected" && mcpLoading !== server.id && (
              <span dir="ltr" className="mt-1 block max-h-24 overflow-y-auto whitespace-pre-wrap break-words text-[12px] text-[var(--m-danger)]">{errors[server.id]}</span>
            )}
          </span>
          {!mcpStatuses[server.id] && (
            <button
              type="button"
              disabled={mcpLoading !== null}
              onClick={() => void reconnect(server)}
              aria-label={tr("settings.connectors.connectName", { name: server.name })}
              className="shrink-0 rounded border border-[var(--m-border)] px-2 py-1 text-[12px] text-[var(--m-text)] hover:bg-[var(--m-surface-2)] disabled:opacity-50"
            >
              {tr("settings.connectors.connect")}
            </button>
          )}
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
                const index = mcpList.findIndex((s) => s.id === server.id);
                onMcpListChange((latest) => latest.filter((s) => s.id !== server.id));
                showUndo(tr("undo.deleted", { name: server.name }), async () => {
                  onMcpListChange((latest) => putBack(latest, index, server));
                  if (!server.enabled || server.trusted !== true) return;
                  // Back in the list either way; the list shows why if it doesn't start.
                  await fetch("/api/mcp", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ action: "ensure", server }),
                  }).catch(() => {});
                });
              } finally {
                setMcpLoading(null);
              }
            }}
            aria-label={tr("settings.connectors.remove", { name: server.name })}
            className="text-[var(--m-text-faint)] hover:text-[var(--m-danger)] text-[12px] shrink-0 disabled:opacity-30"
          >
            ×
          </button>
        </div>
      ))}

      {!form ? (
        <button
          type="button"
          onClick={() => setForm({ name: "", command: "" })}
          className="mt-2 w-full rounded-md border border-dashed border-[var(--m-border)] py-2 text-[12px] text-[var(--m-text-faint)] hover:border-[var(--m-text-faint)] hover:text-[var(--m-text-muted)]"
        >
          {tr("settings.connectors.addServer")}
        </button>
      ) : (
        <div className="mt-2 rounded-md border border-[var(--m-border)] bg-[var(--m-bg)] p-3 space-y-2">
          <input
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder={tr("settings.connectors.namePlaceholder")}
            className="w-full rounded border border-[var(--m-border)] bg-[var(--m-surface)] px-2 py-1.5 text-[12px] text-[var(--m-text)] outline-none focus:border-[var(--m-text-faint)]"
          />
          <input
            value={form.command}
            onChange={(e) => setForm({ ...form, command: e.target.value })}
            placeholder={tr("settings.connectors.commandPlaceholder")}
            className="w-full rounded border border-[var(--m-border)] bg-[var(--m-surface)] px-2 py-1.5 text-[12px] font-mono text-[var(--m-text)] outline-none focus:border-[var(--m-text-faint)]"
          />
          {mcpError && (
            <p className="text-[12px] text-[var(--m-danger)]">{mcpError}</p>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                closeForm();
                setMcpError("");
              }}
              className="text-[12px] text-[var(--m-text-faint)] hover:text-[var(--m-text-muted)] px-3 py-1"
            >
              {tr("settings.cancel")}
            </button>
            <button
              type="button"
              onClick={async () => {
                if (!form.name.trim()) {
                  setMcpError(tr("settings.connectors.nameRequired"));
                  return;
                }
                if (!form.command.trim()) {
                  setMcpError(tr("settings.connectors.commandRequired"));
                  return;
                }
                const newServer: MCPServer = {
                  id: `${Date.now()}-${Math.random()
                    .toString(36)
                    .slice(2)}`,
                  name: form.name.trim(),
                  command: form.command.trim(),
                  enabled: true,
                  trusted: true,
                };
                setMcpLoading(newServer.id);
                const error = await connect(newServer);
                if (error) {
                  setMcpError(error);
                  setMcpLoading(null);
                  return;
                }
                onMcpListChange((latest) => [...latest, newServer]);
                setMcpStatuses((s) => ({
                  ...s,
                  [newServer.id]: "connected",
                }));
                closeForm();
                setMcpError("");
                setMcpLoading(null);
              }}
              className="rounded border border-[var(--m-accent)]/30 bg-[var(--m-accent)]/10 px-3 py-1 text-[12px] text-[var(--m-accent)] hover:bg-[var(--m-accent)]/20"
            >
              {tr("settings.connectors.saveConnect")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
