"use client";

/** The edge between two panels: drag it, or focus it and use the arrow keys, Home and End. */
export function Splitter({
  label, value, min, max, growsTowardStart = false, onChange, onMouseDown,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  /** The panel being sized is after the edge, so moving the edge back widens it. */
  growsTowardStart?: boolean;
  onChange: (next: number) => void;
  onMouseDown: (e: React.MouseEvent) => void;
}) {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={Math.round(value)}
      tabIndex={0}
      title={label}
      onMouseDown={onMouseDown}
      onKeyDown={(e) => {
        const rtl = document.documentElement.dir === "rtl";
        const forward = e.key === (rtl ? "ArrowLeft" : "ArrowRight");
        const back = e.key === (rtl ? "ArrowRight" : "ArrowLeft");
        const next = forward || back ? value + (forward !== growsTowardStart ? 16 : -16) : e.key === "Home" ? min : e.key === "End" ? max : null;
        if (next === null) return;
        e.preventDefault();
        onChange(Math.min(max, Math.max(min, next)));
      }}
      className="relative z-10 -ms-px w-1 shrink-0 cursor-col-resize outline-none after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:bg-transparent after:transition-colors hover:after:bg-[var(--m-accent)]/70 focus-visible:after:bg-[var(--m-accent)] active:after:bg-[var(--m-accent)]"
    />
  );
}
