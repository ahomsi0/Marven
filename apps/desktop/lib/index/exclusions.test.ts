import { describe, expect, it } from "vitest";
import { execFileSync } from "child_process";
import { mkdir, mkdtemp, writeFile } from "fs/promises";
import os from "os";
import path from "path";
import { walkWorkspace } from "./walker";
import { loadWorkspaceExclusions, shouldExclude, isSensitivePath } from "./exclusions";

describe("index exclusions", () => {
  it("blocks common secret paths regardless of gitignore", () => {
    expect(isSensitivePath(".env.local")).toBe(true);
    expect(isSensitivePath("config/service-account-prod.json")).toBe(true);
    expect(isSensitivePath("certs/server.pem")).toBe(true);
    expect(isSensitivePath("src/index.ts")).toBe(false);
  });

  it("loads root gitignore and custom patterns", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "marven-index-ignore-"));
    await writeFile(path.join(root, ".gitignore"), "generated/\n*.secret\n", "utf8");
    const exclusions = await loadWorkspaceExclusions(root, ["vendor/"]);
    expect(shouldExclude("generated", true, exclusions)).toBe(true);
    expect(shouldExclude("src/config.secret", false, exclusions)).toBe(true);
    expect(shouldExclude("vendor", true, exclusions)).toBe(true);
    expect(shouldExclude("src/index.ts", false, exclusions)).toBe(false);
  });

  it("follows nested, parent and private ignore files the way Git does", async () => {
    const repo = await mkdtemp(path.join(os.tmpdir(), "marven-index-nested-"));
    const write = async (file: string, text = "x") => {
      await mkdir(path.dirname(path.join(repo, file)), { recursive: true });
      await writeFile(path.join(repo, file), text, "utf8");
    };
    execFileSync("git", ["init", "-q"], { cwd: repo });
    await write(".gitignore", "*.log\n/apps/web/private/\n");
    await write(".git/info/exclude", "notes-local.txt\n");
    await write("apps/web/.gitignore", "customers.csv\n/data/\n!keep.log\n");
    const files = ["apps/web/app.ts", "apps/web/customers.csv", "apps/web/src/customers.csv", "apps/web/data/x.json", "apps/web/src/data/x.json",
      "apps/web/keep.log", "apps/web/drop.log.log", "apps/web/private/a.ts", "apps/web/notes-local.txt", "other/customers.csv"];
    for (const f of files) await write(f);
    const listed = (dir: string) => execFileSync("git", ["ls-files", "-o", "--exclude-standard"], { cwd: dir, encoding: "utf8" })
      .split("\n").filter((f) => f && !f.endsWith(".gitignore")).sort();
    for (const dir of [repo, path.join(repo, "apps", "web")]) {
      const found: string[] = [];
      for await (const f of walkWorkspace(dir)) found.push(path.relative(dir, f).replaceAll(path.sep, "/"));
      expect(found.filter((f) => !f.endsWith(".gitignore")).sort()).toEqual(listed(dir));
    }
  });
});
