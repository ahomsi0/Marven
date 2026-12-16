import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { serverLaunch, quoteForCmd } = require("../lspManager.js");

describe("language servers on Windows", () => {
  it("runs the package's JS entry with node instead of the .cmd shim", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "marven-lsp-"));
    const pkgDir = path.join(dir, "node_modules", "typescript-language-server");
    fs.mkdirSync(pkgDir, { recursive: true });
    fs.writeFileSync(path.join(pkgDir, "package.json"), JSON.stringify({ bin: { "typescript-language-server": "lib/cli.mjs" } }));
    const win = serverLaunch(dir, "typescript-language-server", ["--stdio"], "win32");
    expect(win).toEqual({ file: "node", args: [path.join(pkgDir, "lib/cli.mjs"), "--stdio"] });
    const mac = serverLaunch(dir, "typescript-language-server", ["--stdio"], "darwin");
    expect(mac.file).toBe(path.join(dir, "node_modules", ".bin", "typescript-language-server"));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("quotes arguments with spaces for cmd.exe", () => {
    expect(quoteForCmd("typescript@6.0.3")).toBe("typescript@6.0.3");
    expect(quoteForCmd("C:\\Users\\Jo Doe\\.marven\\lsp")).toBe('"C:\\Users\\Jo Doe\\.marven\\lsp"');
    expect(quoteForCmd("--no-audit")).toBe("--no-audit");
  });
});
