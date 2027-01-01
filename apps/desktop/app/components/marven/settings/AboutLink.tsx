"use client";

import { Icon } from "../Icons";
import { pressRow } from "./styles";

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
      className={pressRow}
    >
      <span className="min-w-0 flex-1">
        <span className="block text-row text-[var(--m-text)]">{label}</span>
        <span className="block truncate text-ui text-[var(--m-text-muted)]">{hint}</span>
      </span>
      <Icon name="arrow-square-out" className="text-[var(--m-text-muted)]" />
    </button>
  );
}
