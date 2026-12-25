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

  it("leaves them out when the open folder is a subfolder of the repository", async () => {
    const sub = path.join(dir, "apps", "web");
    await fs.mkdir(path.join(dir, "a[1]"), { recursive: true });
    await fs.mkdir(sub, { recursive: true });
    await fs.writeFile(path.join(sub, "app.ts"), "export {}\n");
    await fs.writeFile(path.join(sub, ".env"), "KEY=1\n");
    await fs.writeFile(path.join(dir, ".env.local"), "KEY=2\n");
    await fs.writeFile(path.join(dir, "a[1]", ".env"), "KEY=3\n");

    const out = await executeTool("git_commit", { message: "first" }, sub);

    expect(git("ls-files").trim()).toBe("apps/web/app.ts");
    expect(out).toContain("apps/web/.env");
    expect(git("diff", "--cached", "--name-only")).toBe("");
  });

  it("counts a file renamed to .env as a new one", async () => {
    await fs.writeFile(path.join(dir, "notes.txt"), "KEY=some-long-value-here\n");
    git("add", "-A");
    git("commit", "-qm", "start");
    await fs.rename(path.join(dir, "notes.txt"), path.join(dir, ".env"));
    await executeTool("git_commit", { message: "rename" }, dir);
    expect(git("ls-files").trim()).toBe("");
  });

  it.skipIf(process.platform === "win32")("commits nothing when a secret can't be taken out", async () => {
    // A git whose reset fails, first on the PATH.
    const bin = await fs.mkdtemp(path.join(os.tmpdir(), "marven-git-"));
    const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
    await fs.writeFile(path.join(bin, "git"), `#!/bin/sh\ncase "$*" in *" reset "*) exit 1;; esac\nexec "${real}" "$@"\n`, { mode: 0o755 });
    const PATH = process.env.PATH;
    process.env.PATH = `${bin}:${PATH}`;
    try {
      await fs.writeFile(path.join(dir, "app.ts"), "export {}\n");
      await fs.writeFile(path.join(dir, ".env"), "KEY=1\n");
      const out = await executeTool("git_commit", { message: "first" }, dir);
      expect(out).toMatch(/nothing was committed.*\.env/);
      expect(() => execFileSync(real, ["rev-parse", "HEAD"], { cwd: dir, stdio: "pipe" })).toThrow();
    } finally {
      process.env.PATH = PATH;
      await fs.rm(bin, { recursive: true, force: true });
    }
  });
});
