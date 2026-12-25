"use client";

export function AboutLink({
  label,
  hint,
  href,
}: {
  label: string;
  hint: string;
  href: string;
}) {
  return (
    <button
      type="button"
      onClick={() => {
        const raw = href?.trim() ?? "";
        if (!raw) return;
        let target = raw;
        try {
          target = new URL(raw, typeof window !== "undefined" ? window.location.href : undefined).href;
        } catch {
          return;
        }
        const el =
          typeof window !== "undefined"
            ? (
                window as unknown as {
                  marvenElectron?: {
                    openExternal?: (u: string, b: string) => Promise<unknown>;
                  };
                }
              ).marvenElectron
            : null;
        if (el?.openExternal) void el.openExternal(target, "default").catch(() => {});
        else window.open(target, "_blank", "noopener,noreferrer");
      }}
      className="group flex items-start justify-between gap-3 rounded-lg border border-[var(--m-border-subtle)] bg-[var(--m-surface)] px-4 py-3 text-start transition-all hover:border-[var(--m-accent)]/30 hover:bg-[var(--m-surface-2)]"
    >
      <div className="min-w-0">
        <div className="text-[12px] font-medium text-[var(--m-text)] group-hover:text-[var(--m-accent)]">
          {label}
        </div>
        <div className="mt-0.5 truncate text-[12px] text-[var(--m-text-muted)]">{hint}</div>
      </div>
      <svg
        className="mt-0.5 h-3 w-3 shrink-0 text-[var(--m-text-faint)] transition-colors group-hover:text-[var(--m-accent)]"
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
        strokeWidth={2}
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M14 5l7 7m0 0l-7 7m7-7H3"
        />
      </svg>
    </button>
  );
}
