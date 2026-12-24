import { describe, expect, it } from "vitest";
import { sameRoot, toRelativePath } from "./editorBuffers";

describe("toRelativePath", () => {
  it.each([
    ["/work/app/src/a.ts", "/work/app", "src/a.ts"],
    ["/work/app/src/a.ts", "/work/app/", "src/a.ts"],
    ["/work/app-old/a.ts", "/work/app", "/work/app-old/a.ts"],
    ["./src/a.ts", "/work/app", "src/a.ts"],
    [".env", "/work/app", ".env"],
    ["src/a.ts", null, "src/a.ts"],
    ["C:\\work\\a.ts", "C:\\work", "a.ts"],
  ])("%s in %s", (p, root, expected) => {
    expect(toRelativePath(p, root)).toBe(expected);
  });
});

it("sameRoot ignores a trailing slash and keeps no folder apart", () => {
  expect(sameRoot("/a/", "/a")).toBe(true);
  expect(sameRoot("/a", "/b")).toBe(false);
  expect(sameRoot("/", null)).toBe(false);
  expect(sameRoot(null, undefined)).toBe(true);
});
