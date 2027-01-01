interface MarvenLogoProps {
  size?: number;
  className?: string;
  /** Marven is working: the ring draws itself round and the dot beats. */
  thinking?: boolean;
  /** Beside text that already says it: hidden from screen readers. */
  decorative?: boolean;
}

/**
 * Marven's mark: an open hexagon ring with a solid dot at its centre.
 * electron/create-icon.js draws the same shape for the app and tray icons.
 */
export function MarvenLogo({ size = 24, className = "", thinking = false, decorative = false }: MarvenLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      // Long text beside it must not squash it.
      className={`shrink-0 text-[var(--m-logo)] ${thinking ? "marven-thinking" : ""} ${className}`}
      {...(decorative ? { "aria-hidden": true } : { role: "img", "aria-label": "Marven" })}
    >
      {/* Pointy-top hexagon, open on the upper right */}
      <path
        className="marven-ring"
        pathLength={100}
        d="M24.5 8.9 16 4 5.6 10v12L16 28l10.4-6v-6.5"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle className="marven-dot" cx="16" cy="16" r="3.5" fill="currentColor" />
    </svg>
  );
}
