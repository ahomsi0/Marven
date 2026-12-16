import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { executeTool, looksLikeSecretFile } from "./tools";

describe("looksLikeSecretFile", () => {
  it.each([".env", ".env.local", "config/.env.production", "server.pem", "id_rsa", "deploy/id_ed25519", "credentials.json", "secrets.yaml", ".npmrc"])(
    "flags %s",
    (f) => expect(looksLikeSecretFile(f)).toBe(true),
  );
  it.each([".env.example", ".env.sample", "src/env.ts", "keyboard.ts", "README.md", "id_rsa.pub", "credentials-form.tsx"])(
    "leaves %s alone",
    (f) => expect(looksLikeSecretFile(f)).toBe(false),
  );
});

describe("git_commit keeps new secret files out", () => {
  let dir: string;
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" });
  beforeEach(async () => {
    dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "marven-gitc-")));
    git("init", "-q");
    git("config", "user.email", "t@example.com");
    git("config", "user.name", "T");
  });
  afterEach(() => fs.rm(dir, { recursive: true, force: true }));

  it("commits the code, leaves .env and keys untracked, and says so", async () => {
    await fs.writeFile(path.join(dir, "app.ts"), "export {}\n");
    await fs.writeFile(path.join(dir, ".env"), "OPENAI_API_KEY=sk-test\n");
    await fs.writeFile(path.join(dir, "server.pem"), "-----BEGIN-----\n");
    await fs.writeFile(path.join(dir, ".env.example"), "OPENAI_API_KEY=\n");

    const out = await executeTool("git_commit", { message: "first" }, dir);

    const committed = git("ls-files").trim().split("\n").sort();
    expect(committed).toEqual([".env.example", "app.ts"]);
    expect(out).toContain("Committed files:");
    expect(out).toMatch(/Left out because they look like secrets.*\.env.*server\.pem|Left out because they look like secrets.*server\.pem.*\.env/);
  });
});
