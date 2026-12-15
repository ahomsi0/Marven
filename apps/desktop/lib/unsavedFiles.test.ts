import { describe, expect, it } from "vitest";
import { listUnsavedFiles } from "./unsavedFiles";

describe("listUnsavedFiles", () => {
  it("lists dirty buffers across editors once each, sorted", () => {
    const open = new Map([
      ["src/b.ts", { dirty: true }],
      ["src/clean.ts", { dirty: false }],
    ]);
    const cached = new Map([
      ["src/a.ts", { dirty: true }],
      ["src/b.ts", { dirty: true }],
    ]);
    expect(listUnsavedFiles([open, cached])).toEqual(["src/a.ts", "src/b.ts"]);
  });

  it("is empty when nothing is dirty", () => {
    expect(listUnsavedFiles([new Map([["x", { dirty: false }]])])).toEqual([]);
  });
});
