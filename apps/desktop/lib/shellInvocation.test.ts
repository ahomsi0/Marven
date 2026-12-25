import { expect, it } from "vitest";
import { streamShellCommand } from "./agent/tools";

it("passes quotes in a command through, on every system", async () => {
  const out = await streamShellCommand(`"${process.execPath}" -e "console.log('two  words', 1 + 1)"`, process.cwd(), () => {});
  expect(out).toContain("two  words 2");
});
