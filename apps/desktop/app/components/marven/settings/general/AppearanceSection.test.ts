import { readFileSync } from "fs";
import { expect, it } from "vitest";
import { THEME_PREVIEWS } from "./AppearanceSection";

const css = readFileSync("app/globals.css", "utf8");
const TOKENS: Record<string, string> = { surface2: "surface-2", muted: "text-muted" };

it.each(THEME_PREVIEWS)("the $id preview shows that theme's real colours", ({ id, ...colors }) => {
  const start = css.indexOf(id === "dark" ? ":root {" : `[data-theme="${id}"] {`);
  const theme = css.slice(start, css.indexOf("\n  }", start));
  for (const [name, color] of Object.entries(colors)) expect(theme).toContain(`--m-${TOKENS[name] ?? name}: ${color};`);
});
