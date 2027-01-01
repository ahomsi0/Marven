"use client";

// The notch indicator (electron/notch.js): a black pill that hangs from the
// top of the screen, around the MacBook notch, or floats just below the edge
// on Windows. It shows a voice request's progress while Marven's window is out of sight. Click it to open Marven;
// hover while Marven speaks to stop. What Marven asks is answered here too.

import { useEffect, useRef, useState } from "react";
import type * as React from "react";
import { Icon } from "@/app/components/marven/Icons";
import { MarvenLogo } from "@/app/components/marven/MarvenLogo";
import { useT } from "@/lib/i18n";
import type { NotchState, NotchStatus } from "@/lib/notch/status";

interface NotchBridge {
  ready(): void;
  onStatus(cb: (d: { status: NotchStatus; topInset: number; floating: boolean }) => void): () => void;
  open(): void;
  stop(): void;
  answer(answer: { id: string; value: string; always: boolean }): void;
  setInteractive(on: boolean): void;
}

function notchBridge(): NotchBridge | null {
  if (typeof window === "undefined") return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((window as any).marvenNotch as NotchBridge | undefined) ?? null;
}

const LABEL_KEY: Record<Exclude<NotchState, "idle">, string> = {
  listening: "notch.listening",
  transcribing: "notch.transcribing",
  thinking: "notch.thinking",
  speaking: "notch.speaking",
  reply: "notch.reply",
  error: "notch.error",
  approval: "notch.approval",
  choose: "notch.choose",
};

const DOUBLE_CLICK_MS = 700;

function Wave() {
  return (
    <span className="notch-wave" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((i) => (
        <span key={i} style={{ animationDelay: `${i * 0.11}s` }} />
      ))}
    </span>
  );
}

export default function NotchPage() {
  const { t } = useT();
  const tr = t as unknown as (key: string) => string;
  const bridge = useRef<NotchBridge | null>(null);
  const [status, setStatus] = useState<NotchStatus>({ state: "idle", text: "" });
  // What's drawn: kept through the collapse animation after going idle.
  const [shown, setShown] = useState<NotchStatus>({ state: "idle", text: "" });
  const [topInset, setTopInset] = useState(0);
  const [floating, setFloating] = useState(false);

  useEffect(() => {
    document.documentElement.style.background = "transparent";
    document.body.style.background = "transparent";
    bridge.current = notchBridge();
    const off = bridge.current?.onStatus((d) => {
      setTopInset(Math.max(0, Math.min(60, d.topInset | 0)));
      setFloating(!!d.floating);
      setStatus(d.status);
      if (d.status.state !== "idle") setShown(d.status);
    });
    // Main waits for this before showing the window, so no status is missed.
    bridge.current?.ready();
    return off;
  }, []);

  const open = status.state !== "idle";
  const state = shown.state === "idle" ? "listening" : shown.state;
  const asks = state === "approval" || state === "choose";
  const text = shown.text || (state === "listening" ? tr("notch.hint") : "");
  const wide = asks || text.length > 0;
  const options = shown.options ?? [];
  // Ticked for this question only.
  const [alwaysFor, setAlwaysFor] = useState("");
  const always = !!shown.id && alwaysFor === shown.id;
  // A double click on Approve must not also approve the next question, which comes up in the same place.
  const since = useRef({ id: "", at: 0 });
  if (since.current.id !== (shown.id ?? "")) since.current = { id: shown.id ?? "", at: Date.now() };
  const answer = (value: string) => (e: React.MouseEvent) => {
    e.stopPropagation();
    if (value === "approve" && Date.now() - since.current.at < DOUBLE_CLICK_MS) return;
    if (open && shown.id) bridge.current?.answer({ id: shown.id, value, always });
  };
  const canStop = state === "speaking";

  return (
    <main className="notch-root">
      <style>{`
        html,body{background:transparent!important;overflow:hidden;margin:0}
        .notch-root{display:flex;justify-content:center;align-items:flex-start;height:100vh;font-family:var(--font-sans),system-ui,sans-serif}
        /* Always black, so the light theme's darker blues would be lost on it. */
        [data-theme="light"] .notch-root{--m-accent:#6aa6f8;--m-logo:#6aa6f8}
        .notch-pill{position:relative;background:#000;color:#f2f2f2;border-radius:0 0 18px 18px;box-sizing:border-box;
          transform-origin:top center;transition:transform .22s cubic-bezier(.2,.8,.2,1),opacity .18s ease,width .25s ease;cursor:pointer;user-select:none}
        .notch-pill.closed{transform:scaleY(.35) scaleX(.8);opacity:0}
        .notch-pill::before,.notch-pill::after{content:"";position:absolute;top:0;width:10px;height:10px}
        .notch-pill::before{left:-10px;background:radial-gradient(circle at 0 100%,transparent 10px,#000 10.5px)}
        .notch-pill::after{right:-10px;background:radial-gradient(circle at 100% 100%,transparent 10px,#000 10.5px)}
        .notch-pill.floating{margin-top:10px;background:#1f1f1f;border:1px solid #444;border-radius:20px;box-shadow:0 8px 20px rgba(0,0,0,.35)}
        .notch-pill.floating.closed{transform:translateY(-14px) scale(.96)}
        .notch-pill.floating::before,.notch-pill.floating::after{content:none}
        .notch-row{display:flex;align-items:center;gap:8px;height:28px}
        .notch-error{color:#f87575}
        .notch-label{font-size:13px;color:#b9b9b9;flex:1;white-space:nowrap}
        .notch-step{font-size:12px;color:#b9b9b9;white-space:nowrap;font-variant-numeric:tabular-nums}
        .notch-text{font-size:13px;line-height:18px;color:#f2f2f2;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:4;overflow-wrap:anywhere}
        .notch-text.soft{color:#b9b9b9}
        .notch-code{font-family:var(--font-mono),ui-monospace,monospace;font-size:12px;background:#2a2a2a;border-radius:8px;padding:6px 9px;margin:3px 0 2px;-webkit-line-clamp:unset;display:block}
        .notch-note{font-size:12px;line-height:17px;color:#9a9a9a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px}
        .notch-buttons{display:flex;align-items:center;gap:6px;margin-top:8px}
        .notch-button{height:28px;padding:0 12px;border:0;border-radius:8px;background:#323232;color:#f2f2f2;font-size:13px;font-weight:500;line-height:1;font-family:inherit;cursor:pointer;transition:background-color .15s}
        .notch-button:hover{background:#444}
        .notch-button.main{background:var(--m-accent,#6aa6f8);color:#0b1220}
        .notch-button.main:hover{opacity:.9}
        .notch-hint{flex:1;min-width:0;text-align:end;font-size:12px;color:#9a9a9a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        .notch-options{max-height:158px;overflow-y:auto;margin:4px -6px 0;padding:0;list-style:none;scrollbar-width:thin;scrollbar-color:#555 transparent}
        .notch-option{display:flex;align-items:center;gap:9px;width:100%;height:30px;padding:0 8px;border:0;border-radius:8px;background:transparent;color:#f2f2f2;font-size:13px;font-family:inherit;text-align:start;cursor:pointer}
        .notch-option:hover{background:#323232}
        .notch-option b{width:14px;font-weight:500;color:#9a9a9a;font-variant-numeric:tabular-nums}
        .notch-option span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        .notch-option i{font-style:normal;font-size:12px;color:#9a9a9a;white-space:nowrap}
        .notch-always{display:flex;align-items:center;gap:6px;font-size:12px;color:#b9b9b9;cursor:pointer;white-space:nowrap}
        .notch-always input{accent-color:var(--m-accent,#6aa6f8);margin:0}
        .notch-wave{display:inline-flex;align-items:center;gap:2px;height:16px}
        .notch-wave span{width:3px;height:100%;border-radius:2px;background:var(--m-accent,#6aa6f8);animation:notch-wave .9s ease-in-out infinite;transform-origin:center}
        .notch-stop{display:none;align-items:center;justify-content:center;width:20px;height:20px;border-radius:50%;border:0;background:#323232;color:#f2f2f2;cursor:pointer;padding:0;transition:background-color .15s}
        .notch-stop:hover{background:#444}
        .notch-pill:hover .notch-stop{display:inline-flex}
        .notch-pill:hover .notch-stop + .notch-wave{display:none}
        @keyframes notch-wave{0%,100%{transform:scaleY(.3)}50%{transform:scaleY(1)}}
        @media (prefers-reduced-motion: reduce){.notch-wave span{animation:none}.notch-pill{transition:opacity .15s}}
      `}</style>
      <div
        className={`notch-pill${floating ? " floating" : ""}${open ? "" : " closed"}`}
        style={{ width: wide ? 380 : 260, paddingTop: floating ? 7 : topInset + 4, paddingLeft: 16, paddingRight: 14, paddingBottom: wide ? 11 : floating ? 7 : 8 }}
        role="button"
        tabIndex={-1}
        aria-label={tr("notch.open")}
        onMouseEnter={() => bridge.current?.setInteractive(true)}
        onMouseLeave={() => bridge.current?.setInteractive(false)}
        onClick={() => bridge.current?.open()}
      >
        <div className="notch-row">
          {state === "error"
            ? <Icon name="warning-circle" className="notch-error" />
            : <MarvenLogo size={18} decorative thinking={open && (state === "transcribing" || state === "thinking")} />}
          <span className="notch-label" dir="auto">{shown.title || tr(LABEL_KEY[state])}</span>
          {shown.step && <span className="notch-step">{shown.step}</span>}
          {canStop && (
            <button
              type="button"
              className="notch-stop"
              aria-label={tr("notch.stop")}
              title={tr("notch.stop")}
              onClick={(e) => {
                e.stopPropagation();
                bridge.current?.stop();
              }}
            >
              <Icon name="x" className="h-3 w-3" />
            </button>
          )}
          {(state === "listening" || state === "speaking" || shown.listening) && <Wave />}
        </div>
        {wide && (
          <div aria-live="polite">
            {text && <div className={`notch-text${state === "approval" ? " notch-code" : ""}${shown.text && state !== "choose" ? "" : " soft"}`} dir={state === "approval" ? "ltr" : "auto"}>{text}</div>}
            {shown.note && <div className="notch-note" dir="auto">{shown.note}</div>}
          </div>
        )}
        {state === "choose" && options.length > 0 && (
          <ul className="notch-options" onClick={(e) => e.stopPropagation()}>
            {options.map((o, i) => (
              <li key={o.id}>
                <button type="button" className="notch-option" onClick={answer(o.id)}>
                  <b>{i < 9 ? i + 1 : ""}</b><span dir="ltr">{o.label}</span><i>{o.hint}</i>
                </button>
              </li>
            ))}
          </ul>
        )}
        {state === "approval" && (
          <div className="notch-buttons">
            {shown.answerable ? (
              <>
                <button type="button" className="notch-button main" onClick={answer("approve")}>{tr("notch.approve")}</button>
                <button type="button" className="notch-button" onClick={answer("deny")}>{tr("notch.deny")}</button>
              </>
            ) : (
              <button type="button" className="notch-button main">{tr("notch.open")}</button>
            )}
            <span className="notch-hint">{shown.hint}</span>
          </div>
        )}
        {state === "choose" && (
          <div className="notch-buttons" onClick={(e) => e.stopPropagation()}>
            {shown.more && <button type="button" className="notch-button" onClick={answer("more")}>{tr("notch.more")}</button>}
            <button type="button" className="notch-button" onClick={answer("cancel")}>{tr("notch.cancel")}</button>
            <span className="notch-hint" />
            <label className="notch-always">
              <input type="checkbox" checked={always} onChange={(e) => setAlwaysFor(e.target.checked ? shown.id ?? "" : "")} />
              {tr("notch.dontAsk")}
            </label>
          </div>
        )}
      </div>
    </main>
  );
}
