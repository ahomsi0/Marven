/**
 * Marven's icons: one family (Phosphor, paths in iconPaths.ts) in the text colour.
 *
 * Use `<Icon name="..." />`. Sizes: 16px in buttons, rows and menus (the
 * default), 14px beside 12-13px text, 20px where the icon leads. Set another
 * size with an h-/w- class. Icons are decoration, hidden from screen readers:
 * the button around one carries the name (see IconButton.tsx).
 */
import type { SVGProps } from "react";
import { ICON_PATHS, type IconName } from "./iconPaths";

export type { IconName };

type IconProps = Omit<SVGProps<SVGSVGElement>, "name"> & { className?: string };

export function Icon({ name, className = "", ...rest }: IconProps & { name: IconName }) {
  return (
    // Width and height are attributes, so any h-/w- class wins over them.
    <svg viewBox="0 0 256 256" width={16} height={16} fill="currentColor" aria-hidden className={`shrink-0 ${className}`} {...rest}>
      <path d={ICON_PATHS[name]} />
    </svg>
  );
}
