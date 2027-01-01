"use client";

import { forwardRef, useEffect, useRef, useState, type ButtonHTMLAttributes } from "react";
import { Icon, type IconName } from "./Icons";

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  icon: IconName;
  /** What it does: the tooltip and the name screen readers say. */
  label: string;
  /** "sm" is 28px (rows, toolbars), "md" 32px (the message boxes). */
  size?: "sm" | "md";
  /** For buttons that stay on: shows the on state and tells screen readers. */
  pressed?: boolean;
  /** The icon turns once when pressed (Try again, Refresh). */
  turns?: boolean;
  /** Icon classes, e.g. "rtl:-scale-x-100" for arrows. */
  iconClassName?: string;
}

/** The one button-with-an-icon: quiet, lights up under the pointer, gives a little when pressed. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon, label, size = "sm", pressed, turns, iconClassName = "", className = "", onClick, ...rest },
  ref,
) {
  const [turn, setTurn] = useState(0);
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      onClick={(e) => {
        if (turns) setTurn((n) => n + 1);
        onClick?.(e);
      }}
      className={`icon-button ${size === "md" ? "h-8 w-8" : "h-7 w-7"} ${className}`}
      {...rest}
    >
      <Icon key={turn} name={icon} className={`${turn ? "icon-turn" : ""} ${iconClassName}`} />
    </button>
  );
});

/** Copies, then shows a tick for a moment. `onCopy` says whether it worked. */
export function CopyButton({ onCopy, label, copiedLabel, ...rest }: Omit<IconButtonProps, "icon" | "onCopy" | "onClick"> & { onCopy: () => Promise<boolean> | boolean; copiedLabel: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <IconButton
      {...rest}
      icon={copied ? "check" : "copy"}
      label={copied ? copiedLabel : label}
      iconClassName={copied ? "icon-pop text-[var(--m-success)]" : ""}
      onClick={async () => {
        if (!(await onCopy())) return;
        setCopied(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), 1500);
      }}
    />
  );
}
