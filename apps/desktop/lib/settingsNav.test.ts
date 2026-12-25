import { describe, expect, it } from "vitest";
import i18n from "@/lib/i18n";
import { SETTINGS_PAGES, SETTINGS_TERMS, searchSettings } from "./settingsNav";

const tr = (key: string) => i18n.t(key as "settings.title");
const search = (query: string) => searchSettings(query, SETTINGS_PAGES, tr);

describe("settings search", () => {
  it("only names settings that exist", () => {
    for (const key of Object.values(SETTINGS_TERMS).flat()) expect(i18n.exists(`settings.${key}`), key).toBe(true);
    for (const page of SETTINGS_PAGES) expect(i18n.exists(`settings.pages.${page}.title`), page).toBe(true);
  });

  it("finds a setting by its name, in any word order", () => {
    expect(search("format on save")).toEqual([{ page: "editor", found: ["Format on save"] }]);
    expect(search("key push").map((r) => r.page)).toContain("voice");
  });

  it("finds a page by its title, and says when there's nothing", () => {
    expect(search("appearance")[0]).toEqual({ page: "appearance", found: [] });
    expect(search("zzz")).toEqual([]);
  });
});
