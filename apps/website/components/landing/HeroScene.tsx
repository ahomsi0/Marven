"use client";

import { useRef, useState, type CSSProperties } from "react";
import { toggleTheme, useTheme } from "@/components/ThemeToggle";

/** The sky and hills, with the moon between them so it can set. Art: scripts/draw-hero-scene.py. */
export function Scenery() {
  return (
    <div className="px-world">
      <Layer name="sky" />
      <Orb className="px-orb-sky hidden xl:block" />
      <Layer name="hills" />
    </div>
  );
}

function Layer({ name }: { name: string }) {
  return (
    <span aria-hidden="true" className={`px-layer px-${name}`}>
      <i data-day="" />
      <i data-night="" />
    </span>
  );
}

/** The moon, or the sun by day. Pressing it lets it set, changes the theme, and brings up the other one. */
export function Orb({ className }: { className: string }) {
  const theme = useTheme();
  const body = useRef<HTMLSpanElement>(null);
  const busy = useRef(false);

  const press = async () => {
    const el = body.current;
    if (busy.current) return;
    if (!el || matchMedia("(prefers-reduced-motion: reduce)").matches) return toggleTheme();
    busy.current = true;
    const up = { transform: "none" };
    const down = { transform: "translateY(calc(var(--px) * 150))" };
    try {
      const set = el.animate([up, down], { duration: 650, easing: "cubic-bezier(0.5, 0, 0.9, 0.6)", fill: "forwards" });
      await set.finished;
      toggleTheme();
      const rise = el.animate([down, up], { duration: 900, easing: "cubic-bezier(0.15, 0.6, 0.3, 1)" });
      set.cancel();
      await rise.finished;
    } finally {
      busy.current = false;
    }
  };

  const label = theme === "light" ? "Let the sun set (dark theme)" : "Let the moon set (light theme)";
  return (
    <button type="button" onClick={press} aria-label={label} title={label} className={`px-orb ${className}`}>
      <span ref={body} className="px-layer">
        <i data-day="" />
        <i data-night="" />
      </span>
    </button>
  );
}

/**
 * Where each pine stands, in art pixels: [x, height, distance from the bottom], as the drawing
 * script prints them. `small` is the place (in %) of the few that move in front of the app's
 * lower edge on screens too narrow to show the hills beside it.
 */
const PINES: { at: [number, number, number]; small?: number }[] = [
  { at: [8, 58, 42] },
  { at: [30, 44, 43], small: 8 },
  { at: [52, 66, 43] },
  { at: [80, 40, 45], small: 21 },
  { at: [104, 50, 44] },
  { at: [131, 34, 41], small: 33 },
  { at: [504, 38, 38], small: 70 },
  { at: [530, 52, 39] },
  { at: [554, 42, 40], small: 82 },
  { at: [578, 68, 39] },
  { at: [602, 48, 41], small: 94 },
  { at: [628, 60, 41] },
];
// Shorter ones stand further back.
const BACK_TO_FRONT = PINES.map((pine, row) => ({ ...pine, row })).sort((a, b) => a.at[1] - b.at[1]);

/** Pines that sway as the pointer passes. Pressing one sends out a bird by day, or fireflies at night. */
export function Pines() {
  return (
    <div aria-hidden="true" className="px-world pointer-events-none">
      {BACK_TO_FRONT.map((pine) => (
        <Pine key={pine.row} {...pine} />
      ))}
    </div>
  );
}

function Pine({ at: [x, height, bottom], small, row }: (typeof BACK_TO_FRONT)[number]) {
  const [move, setMove] = useState<"" | "sway" | "shake">("");
  const [visitor, setVisitor] = useState(0);
  return (
    <span
      className={`px-pine ${small === undefined ? "hidden xl:block" : ""}`}
      data-move={move || undefined}
      data-side={x < 320 ? "left" : "right"}
      style={{ "--x": x, "--h": height, "--y": bottom, "--row": row, "--small": `${small ?? 0}%` } as CSSProperties}
      onAnimationEnd={(e) => {
        if (e.animationName === "px-sway") setMove("");
        if (e.animationName === "px-visit") setVisitor(0);
      }}
    >
      <span className="px-layer">
        <i data-day="" />
        <i data-night="" />
      </span>
      {visitor > 0 && (
        <span key={visitor} className="px-visitor">
          <i className="px-bird" />
          {[0, 1, 2, 3, 4, 5].map((n) => (
            <i key={n} className="px-firefly" style={{ "--n": n } as CSSProperties} />
          ))}
        </span>
      )}
      <span
        className="px-touch"
        onPointerEnter={() => setMove((m) => m || "sway")}
        onClick={() => {
          setMove("shake");
          setVisitor((v) => v + 1);
        }}
      />
    </span>
  );
}
