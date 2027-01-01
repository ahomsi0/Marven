"use client";

// The notch indicator (electron/notch.js): a black pill that hangs from the
// top of the screen, around the MacBook notch, or floats just below the edge
// on Windows. It shows a voice request's progress while Marven's window is out of sight. Click it to open Marven;
// hover while Marven speaks to stop.

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/app/components/marven/Icons";
import { MarvenLogo } from "@/app/components/marven/MarvenLogo";
import { useT } from "@/lib/i18n";
import type { NotchState, NotchStatus } from "@/lib/notch/status";

interface NotchBridge {
  ready(): void;
  onStatus(cb: (d: { status: NotchStatus; topInset: number; floating: boolean }) => void): () => void;
  open(): void;
  stop(): void;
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
};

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
  const wide = shown.text.length > 0;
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
        .notch-line{font-size:13px;line-height:18px;color:#f2f2f2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding-bottom:10px}
        .notch-line.quote{color:#b9b9b9}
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
        style={{ width: wide ? 380 : 260, paddingTop: floating ? 7 : topInset + 4, paddingLeft: 16, paddingRight: 14, paddingBottom: wide ? 0 : floating ? 7 : 8 }}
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
          <span className="notch-label">{tr(LABEL_KEY[state])}</span>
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
          {(state === "listening" || state === "speaking") && <Wave />}
        </div>
        {wide && (
          <div className={`notch-line${state === "thinking" ? " quote" : ""}`} dir="auto">
            {state === "thinking" ? `“${shown.text}”` : shown.text}
          </div>
        )}
      </div>
    </main>
  );
}
