import { describe, expect, it } from "vitest";
import { appMenuTemplate } from "./appMenu";

type Item = { role?: string; label?: string; accelerator?: string; submenu?: Item[] };
const flatten = (items: Item[]): Item[] => items.flatMap((i) => [i, ...flatten(i.submenu ?? [])]);

describe("application menu", () => {
  it.each(["darwin", "win32", "linux"] as const)("can't reload Marven by shortcut on %s", (platform) => {
    for (const isPackaged of [true, false]) {
      const items = flatten(appMenuTemplate({ platform, isPackaged }) as Item[]);
      // viewMenu would bring the reload items back with it.
      expect(items.some((i) => ["reload", "forceReload", "viewMenu"].includes(i.role ?? ""))).toBe(false);
      expect(items.some((i) => i.accelerator)).toBe(false);
    }
  });

  it("offers a reload in development only", () => {
    const labels = (isPackaged: boolean) => flatten(appMenuTemplate({ platform: "darwin", isPackaged }) as Item[]).map((i) => i.label);
    expect(labels(false)).toContain("Reload Marven");
    expect(labels(true)).not.toContain("Reload Marven");
  });

  it("keeps copy, paste and quit working on macOS", () => {
    const roles = (appMenuTemplate({ platform: "darwin", isPackaged: true }) as Item[]).map((i) => i.role);
    expect(roles).toEqual(expect.arrayContaining(["appMenu", "editMenu", "windowMenu"]));
  });
});
