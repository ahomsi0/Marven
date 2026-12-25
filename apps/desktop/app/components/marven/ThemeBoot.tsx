"use client";

import { useTheme } from "@/lib/theme";

/** Keeps every window on the chosen theme, including when it follows the system. */
export function ThemeBoot() {
  useTheme();
  return null;
}
