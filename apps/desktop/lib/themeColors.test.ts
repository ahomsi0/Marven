import { readFileSync, readdirSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

const css = readFileSync("app/globals.css", "utf8");
const block = (selector: string) => {
  const start = css.indexOf(`${selector} {`);
  return Object.fromEntries([...css.slice(start, css.indexOf("\n  }", start)).matchAll(/--m-([\w-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
};

type Rgb = [number, number, number];
const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const luminance = (c: Rgb) => {
  const [r, g, b] = c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb) => {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
/** `top` at 10% over `under`: what buttons and diff lines use behind their own colour. */
const tint = (top: Rgb, under: Rgb) => top.map((v, i) => v * 0.1 + under[i] * 0.9) as Rgb;

describe.each([":root", '[data-theme="light"]', '[data-theme="midnight"]', '[data-theme="aurora"]'])("%s", (selector) => {
  const theme = block(selector);
  const surfaces = ["bg", "surface", "surface-2"].map((s) => rgb(theme[s]));

  it.each(["text", "text-muted", "text-faint", "accent", "danger", "success", "warn", "violet", "link", "cloud", "local"])("%s can be read on every surface", (name) => {
    const color = rgb(theme[name]);
    for (const surface of surfaces) {
      expect(contrast(color, surface)).toBeGreaterThanOrEqual(4.5);
      if (!name.startsWith("text")) expect(contrast(color, tint(color, surface))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("has readable text on accent buttons", () => expect(contrast(rgb(theme.bg), rgb(theme.accent))).toBeGreaterThanOrEqual(4.5));
});

it("components take their colours from the theme, so none is fixed to one of them", () => {
  const files = (readdirSync("app/components", { recursive: true }) as string[]).filter((f) => f.endsWith(".tsx") && !f.includes(".test."));
  const fixed = files.flatMap((f) =>
    [...readFileSync(path.join("app/components", f), "utf8").matchAll(/(?:text|bg|border|placeholder)-(?:\[#[0-9a-f]{3,6}\]|(?:red|green|emerald|amber|yellow|blue|purple|slate)-(?!600"|700|800)\d+)/g)].map((m) => `${f}: ${m[0]}`));
  expect(fixed.filter((f) => !f.includes("bg-red-600"))).toEqual([]);
});
