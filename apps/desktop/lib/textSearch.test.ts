import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { searchText } from "./textSearch";

let root: string;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "marven-search-"));
  await fs.mkdir(path.join(root, "src"), { recursive: true });
  await fs.mkdir(path.join(root, "node_modules/pkg"), { recursive: true });
  await fs.writeFile(path.join(root, "src/app.py"), "def needle():\n    return 1\n");
  await fs.writeFile(path.join(root, "src/Main.go"), "// NEEDLE here\r\nfunc main() {}\n");
  await fs.writeFile(path.join(root, "node_modules/pkg/index.js"), "needle");
  await fs.writeFile(path.join(root, "img.bin"), Buffer.from([0x6e, 0x65, 0x65, 0x64, 0x6c, 0x65, 0, 1, 2]));
});
afterEach(() => fs.rm(root, { recursive: true, force: true }));

describe("searchText", () => {
  it("finds matches in every text file type, skipping dependencies and binaries", async () => {
    const { matches } = await searchText(root, "needle");
    expect(matches.map((m) => `${m.path}:${m.line}`).sort()).toEqual(["src/Main.go:1", "src/app.py:1"]);
  });

  it("honours case sensitivity and regex", async () => {
    expect((await searchText(root, "needle", { caseSensitive: true })).matches.map((m) => m.path)).toEqual(["src/app.py"]);
    expect((await searchText(root, "^func \\w+", { regex: true })).matches).toEqual([
      { path: "src/Main.go", line: 2, text: "func main() {}" },
    ]);
    await expect(searchText(root, "(", { regex: true })).rejects.toThrow();
  });

  it("says when it stopped early", async () => {
    const r = await searchText(root, "needle", { maxMatches: 1 });
    expect(r.matches).toHaveLength(1);
    expect(r.truncated).toBe(true);
  });
});
