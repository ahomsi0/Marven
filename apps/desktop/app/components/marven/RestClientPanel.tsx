"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import type { RestRequest, RestMethod, RestHeader } from "@/types";
import { loadRestRequest, saveRestRequest } from "@/lib/restStorage";
import i18n, { useT } from "@/lib/i18n";
import { Dropdown } from "./Dropdown";
import { IconButton } from "./IconButton";
import { Icon } from "./Icons";
import { mainButton } from "./settings/styles";

const REST_METHODS: RestMethod[] = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

const METHOD_COLORS: Record<RestMethod, string> = {
  GET: "text-[var(--m-success)]",
  POST: "text-[var(--m-cloud)]",
  PUT: "text-[var(--m-warn)]",
  PATCH: "text-[var(--m-violet)]",
  DELETE: "text-[var(--m-danger)]",
  HEAD: "text-[var(--m-text-faint)]",
  OPTIONS: "text-[var(--m-text-faint)]",
};

interface RestResponse {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string;
  durationMs: number;
}

function statusColor(status: number): string {
  if (status >= 200 && status < 300) return "text-[var(--m-success)]";
  if (status >= 300 && status < 400) return "text-[var(--m-cloud)]";
  if (status >= 400 && status < 500) return "text-[var(--m-warn)]";
  return "text-[var(--m-danger)]";
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

const FIELD = "rounded-md border border-[var(--m-border)] bg-[var(--m-bg)] text-[var(--m-text)] outline-none transition-colors hover:border-[var(--m-text-faint)] placeholder:text-[var(--m-text-faint)] focus:border-[var(--m-accent)]";

function TabButton({ active, label, onClick }: { active: boolean; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`h-7 rounded-md px-2.5 text-ui transition-colors ${
        active ? "bg-[var(--m-surface-3)] text-[var(--m-text)]" : "text-[var(--m-text-muted)] hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)]"
      }`}
    >
      {label}
    </button>
  );
}

interface Props {
  requestId: string;
  workspaceRoot: string | null;
}

export function RestClientPanel({ requestId }: Props) {
  const { t } = useT();
  const [request, setRequest] = useState<RestRequest>(() => {
    const saved = loadRestRequest(requestId);
    return saved ?? {
      id: requestId,
      name: "New Request",
      method: "GET",
      url: "",
      headers: [{ key: "Content-Type", value: "application/json", enabled: false }],
      body: "",
      bodyType: "none",
    };
  });
  const [response, setResponse] = useState<RestResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [requestTab, setRequestTab] = useState<"headers" | "body">("headers");
  const [responseTab, setResponseTab] = useState<"body" | "headers">("body");
  const [error, setError] = useState<string | null>(null);
  const [editingName, setEditingName] = useState(false);
  const nameInputRef = useRef<HTMLInputElement>(null);

  // Auto-save on change (debounced)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleAutoSave = useCallback((req: RestRequest) => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      saveRestRequest(req);
    }, 500);
  }, []);

  useEffect(() => {
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, []);

  function updateRequest(patch: Partial<RestRequest>) {
    setRequest((prev) => {
      const next = { ...prev, ...patch };
      scheduleAutoSave(next);
      return next;
    });
  }

  // Header operations
  function updateHeader(index: number, patch: Partial<RestHeader>) {
    setRequest((prev) => {
      const next = {
        ...prev,
        headers: prev.headers.map((h, i) => (i === index ? { ...h, ...patch } : h)),
      };
      scheduleAutoSave(next);
      return next;
    });
  }

  function addHeader() {
    setRequest((prev) => {
      const next = {
        ...prev,
        headers: [...prev.headers, { key: "", value: "", enabled: true }],
      };
      scheduleAutoSave(next);
      return next;
    });
  }

  function removeHeader(index: number) {
    setRequest((prev) => {
      const next = { ...prev, headers: prev.headers.filter((_, i) => i !== index) };
      scheduleAutoSave(next);
      return next;
    });
  }

  async function sendRequest() {
    if (!request.url.trim()) {
      setError(i18n.t("panels.rest.enterUrl"));
      return;
    }
    setError(null);
    setLoading(true);

    let url = request.url.trim();
    if (!url.startsWith("http://") && !url.startsWith("https://")) {
      url = `https://${url}`;
    }

    const headers: Record<string, string> = {};
    for (const h of request.headers) {
      if (h.enabled && h.key.trim()) {
        headers[h.key.trim()] = h.value;
      }
    }

    const hasBody =
      request.bodyType !== "none" &&
      !["GET", "HEAD"].includes(request.method) &&
      request.body.trim();

    const start = Date.now();
    try {
      const res = await fetch(url, {
        method: request.method,
        headers,
        body: hasBody ? request.body : undefined,
      });

      const durationMs = Date.now() - start;
      const rawBody = await res.text();

      // Collect response headers
      const resHeaders: Record<string, string> = {};
      res.headers.forEach((val, key) => {
        resHeaders[key] = val;
      });

      // Try to pretty-print JSON
      let formattedBody = rawBody;
      const ct = res.headers.get("content-type") ?? "";
      if (ct.includes("json")) {
        try {
          formattedBody = JSON.stringify(JSON.parse(rawBody), null, 2);
        } catch {
          // keep raw
        }
      }

      setResponse({
        status: res.status,
        statusText: res.statusText,
        headers: resHeaders,
        body: formattedBody,
        durationMs,
      });
    } catch (err) {
      const durationMs = Date.now() - start;
      const msg = err instanceof Error ? err.message : String(err);
      setResponse({
        status: 0,
        statusText: i18n.t("panels.rest.networkError"),
        headers: {},
        body: msg,
        durationMs,
      });
    } finally {
      setLoading(false);
    }
  }

  const enabledHeaderCount = request.headers.filter((h) => h.enabled && h.key.trim()).length;

  return (
    <div className="flex h-full flex-col bg-[var(--m-bg)] text-ui">
      {/* Request name */}
      <div className="flex h-10 shrink-0 items-center px-2">
        {editingName ? (
          <input
            ref={nameInputRef}
            autoFocus
            value={request.name}
            onChange={(e) => updateRequest({ name: e.target.value })}
            onBlur={() => setEditingName(false)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === "Escape") setEditingName(false);
            }}
            className={`h-7 min-w-0 px-2 ${FIELD}`}
          />
        ) : (
          <button
            type="button"
            onClick={() => {
              setEditingName(true);
              requestAnimationFrame(() => nameInputRef.current?.select());
            }}
            className="h-7 min-w-0 truncate rounded-md px-2 font-medium text-[var(--m-text)] transition-colors hover:bg-[var(--m-surface-2)]"
            title={t("panels.rest.rename")}
          >
            {request.name}
          </button>
        )}
      </div>

      {/* Request line: Method + URL + Send */}
      <div className="flex shrink-0 items-center gap-1.5 px-2 pb-2">
        <Dropdown
          size="sm"
          aria-label={t("panels.rest.method")}
          value={request.method}
          onChange={(method) => updateRequest({ method })}
          options={REST_METHODS.map((m) => ({ value: m, label: m, className: METHOD_COLORS[m] }))}
          className="h-8 shrink-0 font-mono font-medium"
        />

        <input
          type="text"
          value={request.url}
          onChange={(e) => updateRequest({ url: e.target.value })}
          onKeyDown={(e) => { if (e.key === "Enter") sendRequest(); }}
          placeholder="https://api.example.com/endpoint"
          dir="ltr"
          spellCheck={false}
          className={`h-8 min-w-0 flex-1 px-2.5 font-mono text-caption ${FIELD}`}
        />

        <button
          type="button"
          onClick={sendRequest}
          disabled={loading}
          className={mainButton}
        >
          {loading ? "…" : t("panels.rest.send")}
        </button>
      </div>

      {/* Request config tabs */}
      <div className="flex shrink-0 items-center gap-0.5 px-2">
        <TabButton active={requestTab === "headers"} label={`${t("panels.rest.headers")}${enabledHeaderCount > 0 ? ` (${enabledHeaderCount})` : ""}`} onClick={() => setRequestTab("headers")} />
        <TabButton active={requestTab === "body"} label={t("panels.rest.body")} onClick={() => setRequestTab("body")} />
      </div>

      {/* Request config area */}
      <div className="shrink-0 border-b border-[var(--m-border-subtle)]" style={{ minHeight: 140, maxHeight: 200 }}>
        {requestTab === "headers" ? (
          <div className="overflow-y-auto" style={{ maxHeight: 200 }}>
            <table className="w-full">
              <thead>
                <tr className="border-b border-[var(--m-border-subtle)]">
                  <th className="w-8" />
                  <th className="px-2 py-1.5 text-start text-caption font-medium text-[var(--m-text-faint)]">{t("panels.rest.key")}</th>
                  <th className="px-2 py-1.5 text-start text-caption font-medium text-[var(--m-text-faint)]">{t("panels.rest.value")}</th>
                  <th className="w-9" />
                </tr>
              </thead>
              <tbody>
                {request.headers.map((header, i) => (
                  <tr key={i} className="border-b border-[var(--m-border-subtle)]/50 hover:bg-[var(--m-surface-2)]/50">
                    <td className="ps-3">
                      <input
                        type="checkbox"
                        checked={header.enabled}
                        onChange={(e) => updateHeader(i, { enabled: e.target.checked })}
                        className="block accent-[var(--m-accent)]"
                      />
                    </td>
                    <td className="px-1 py-0.5">
                      <input
                        type="text"
                        value={header.key}
                        onChange={(e) => updateHeader(i, { key: e.target.value })}
                        placeholder="Header-Name"
                        spellCheck={false}
                        className={`h-7 w-full rounded-md bg-transparent px-1 font-mono text-caption outline-none placeholder:text-[var(--m-text-faint)] focus:bg-[var(--m-surface-2)] ${
                          header.enabled ? "text-[var(--m-text)]" : "text-[var(--m-text-faint)] line-through"
                        }`}
                      />
                    </td>
                    <td className="px-1 py-0.5">
                      <input
                        type="text"
                        value={header.value}
                        onChange={(e) => updateHeader(i, { value: e.target.value })}
                        placeholder={t("panels.rest.valuePlaceholder")}
                        spellCheck={false}
                        className={`h-7 w-full rounded-md bg-transparent px-1 font-mono text-caption outline-none placeholder:text-[var(--m-text-faint)] focus:bg-[var(--m-surface-2)] ${
                          header.enabled ? "text-[var(--m-text-muted)]" : "text-[var(--m-text-faint)] line-through"
                        }`}
                      />
                    </td>
                    <td className="px-1 py-0.5">
                      <IconButton icon="trash" label={t("panels.rest.removeHeader")} onClick={() => removeHeader(i)} iconClassName="h-3.5 w-3.5" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button
              type="button"
              onClick={addHeader}
              className="m-1 flex h-7 items-center gap-1.5 rounded-md px-2 text-[var(--m-text-muted)] transition-colors hover:bg-[var(--m-surface-2)] hover:text-[var(--m-text)]"
            >
              <Icon name="plus" className="h-3.5 w-3.5" />
              {t("panels.rest.addHeader")}
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-2 p-3" style={{ maxHeight: 200 }}>
            <div className="flex items-center gap-2">
              <span id={`${request.id}-body-type`} className="text-[var(--m-text-muted)]">{t("panels.rest.type")}</span>
              <Dropdown<RestRequest["bodyType"]>
                size="sm"
                aria-labelledby={`${request.id}-body-type`}
                value={request.bodyType}
                onChange={(bodyType) => updateRequest({ bodyType })}
                options={[
                  { value: "none", label: t("panels.rest.typeNone") },
                  { value: "json", label: "JSON" },
                  { value: "text", label: t("panels.rest.typeText") },
                  { value: "form", label: t("panels.rest.typeForm") },
                ]}
              />
            </div>
            {request.bodyType !== "none" && (
              <textarea
                value={request.body}
                onChange={(e) => updateRequest({ body: e.target.value })}
                placeholder={request.bodyType === "json" ? '{\n  "key": "value"\n}' : t("panels.rest.bodyPlaceholder")}
                dir={request.bodyType === "json" ? "ltr" : "auto"}
                spellCheck={false}
                className={`flex-1 resize-none p-2 font-mono text-caption leading-5 ${FIELD}`}
                style={{ minHeight: 100 }}
              />
            )}
            {request.bodyType === "none" && (
              <p className="text-[var(--m-text-muted)]">{t("panels.rest.selectType")}</p>
            )}
          </div>
        )}
      </div>

      {/* Error */}
      {error && (
        <div className="shrink-0 bg-[var(--m-danger)]/10 px-3 py-2 text-[var(--m-danger)]">
          {error}
        </div>
      )}

      {/* Response area */}
      <div className="flex min-h-0 flex-1 flex-col">
        {response ? (
          <>
            {/* Response status bar */}
            <div className="flex shrink-0 items-center gap-3 py-1.5 ps-3 pe-2">
              <span className={`min-w-0 truncate font-medium ${response.status > 0 ? statusColor(response.status) : "text-[var(--m-danger)]"}`}>
                {response.status > 0 ? `${response.status} ${response.statusText}` : response.statusText}
              </span>
              <span className="shrink-0 text-caption tabular-nums text-[var(--m-text-faint)]">{response.durationMs}ms</span>
              <span className="shrink-0 text-caption tabular-nums text-[var(--m-text-faint)]">
                {formatBytes(new TextEncoder().encode(response.body).length)}
              </span>

              {/* Response tabs */}
              <div className="ms-auto flex shrink-0 items-center gap-0.5">
                <TabButton active={responseTab === "body"} label={t("panels.rest.body")} onClick={() => setResponseTab("body")} />
                <TabButton active={responseTab === "headers"} label={`${t("panels.rest.headers")} (${Object.keys(response.headers).length})`} onClick={() => setResponseTab("headers")} />
              </div>
            </div>

            {/* Response body / headers */}
            <div className="min-h-0 flex-1 overflow-y-auto">
              {responseTab === "body" ? (
                <pre dir={response.body ? "ltr" : undefined} className="whitespace-pre-wrap break-words px-3 py-2 font-mono text-caption leading-5 text-[var(--m-text)]">
                  {response.body || <span className="text-[var(--m-text-muted)]">{t("panels.rest.emptyBody")}</span>}
                </pre>
              ) : (
                <table className="w-full">
                  <tbody>
                    {Object.entries(response.headers).map(([key, val]) => (
                      <tr key={key} className="border-b border-[var(--m-border-subtle)]/50 hover:bg-[var(--m-surface-2)]/50">
                        <td className="whitespace-nowrap px-3 py-1.5 align-top font-mono text-caption text-[var(--m-text-muted)]">{key}</td>
                        <td className="break-all px-3 py-1.5 font-mono text-caption text-[var(--m-text)]">{val}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center">
            <div className="flex flex-col items-center gap-2 text-[var(--m-text-muted)]">
              {loading ? (
                <>
                  <Icon name="circle-notch" className="h-5 w-5 animate-spin" />
                  <span>{t("panels.rest.sending")}</span>
                </>
              ) : (
                <>
                  <Icon name="lightning" className="h-5 w-5" />
                  <span>{t("panels.rest.start")}</span>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
