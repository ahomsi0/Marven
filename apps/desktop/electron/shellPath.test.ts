import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askLoginShell, startShellPath } from "./shellPath";

let dir: string;
let cacheFile: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "marven-path-"));
  cacheFile = path.join(dir, "shell-path.json");
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

const start = (env: Record<string, string>, askShell: (env: Record<string, string | undefined>) => Promise<string | null>, waitMs?: number) =>
  startShellPath({ cacheFile, env, platform: "darwin", askShell, ...(waitMs ? { waitMs } : {}) });
const remember = (value: string) => fs.writeFileSync(cacheFile, JSON.stringify({ path: value }));
const never = () => new Promise<string>(() => {});

describe("the login shell's PATH", () => {
  it("is waited for on the first launch and remembered", async () => {
    const env = { PATH: "/usr/bin", HOME: "/home/me" };
    await start(env, async () => "/home/me/.nvm/versions/node/v24/bin:/usr/bin").ready;
    expect(env.PATH.split(":")[0]).toBe("/home/me/.nvm/versions/node/v24/bin");
    expect(env.PATH).toContain("/opt/homebrew/bin");
    expect(JSON.parse(fs.readFileSync(cacheFile, "utf8")).path).toBe("/home/me/.nvm/versions/node/v24/bin:/usr/bin");
  });

  it("is used from the last launch without waiting for the shell", async () => {
    remember("/remembered/bin:/usr/bin");
    const env = { PATH: "/usr/bin" };
    const shell = start(env, never);
    expect(env.PATH.startsWith("/remembered/bin:")).toBe(true);
    await shell.ready;
  });

  it("replaces the remembered one once the shell has answered", async () => {
    remember("/old/bin");
    const env = { PATH: "/usr/bin" };
    await start(env, async () => "/new/bin").updated;
    expect(env.PATH.startsWith("/new/bin:")).toBe(true);
    expect(env.PATH).not.toContain("/old/bin");
    expect(JSON.parse(fs.readFileSync(cacheFile, "utf8")).path).toBe("/new/bin");
  });

  it("keeps what it has when the shell fails, and doesn't start without a PATH", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const env = { PATH: "/usr/bin" };
    await start(env, async () => { throw new Error("no shell"); }).ready;
    expect(env.PATH.startsWith("/usr/bin:")).toBe(true);
    expect(fs.existsSync(cacheFile)).toBe(false);
  });

  it("doesn't hold up the first launch when the shell never answers", async () => {
    const env = { PATH: "/usr/bin" };
    await start(env, never, 20).ready;
    expect(env.PATH.startsWith("/usr/bin:")).toBe(true);
  });

  it("asks again when the remembered file is damaged", async () => {
    fs.writeFileSync(cacheFile, "{");
    const env = { PATH: "/usr/bin" };
    await start(env, async () => "/found/bin").ready;
    expect(env.PATH.startsWith("/found/bin:")).toBe(true);
  });

  it("asks the shell with the PATH Marven was started with, so removed folders go away", async () => {
    remember("/removed/bin:/usr/bin");
    const env = { PATH: "/usr/bin" };
    await start(env, async (given) => `/added/bin:${given.PATH}`).updated;
    expect(env.PATH.startsWith("/added/bin:/usr/bin:")).toBe(true);
    expect(env.PATH).not.toContain("/removed/bin");
  });

  it.skipIf(process.platform === "win32")("is read from a real shell, whatever its start-up files print", async () => {
    fs.writeFileSync(path.join(dir, ".zshrc"), 'echo "welcome"; export PATH="/from/rc:$PATH"\n');
    fs.writeFileSync(path.join(dir, ".bash_profile"), 'echo "welcome"; export PATH="/from/rc:$PATH"\n');
    const found = await askLoginShell({ PATH: "/usr/bin:/bin", HOME: dir, ZDOTDIR: dir });
    expect(found).toContain("/from/rc:");
    expect(found).toContain("/usr/bin");
    expect(found).not.toContain("welcome");
  });

  const rc = (code: string) => {
    for (const file of [".zshrc", ".bash_profile"]) fs.writeFileSync(path.join(dir, file), code);
  };

  it.skipIf(process.platform === "win32")("doesn't wait for a start-up file that asks something", async () => {
    rc('read -r answer; export PATH="/from/rc:$PATH"\n');
    expect(await askLoginShell({ PATH: "/usr/bin:/bin", HOME: dir, ZDOTDIR: dir }, 4000)).toContain("/from/rc:");
  });

  it.skipIf(process.platform === "win32")("gives nothing, not another shell's PATH, when the user's shell is too slow", async () => {
    rc("sleep 5\n");
    expect(await askLoginShell({ PATH: "/usr/bin:/bin", HOME: dir, ZDOTDIR: dir }, 300)).toBeNull();
  });

  it("leaves Windows alone", async () => {
    const env = { PATH: "C:\\Windows" };
    const askShell = vi.fn();
    await startShellPath({ cacheFile, env, platform: "win32", askShell }).ready;
    expect(env.PATH).toBe("C:\\Windows");
    expect(askShell).not.toHaveBeenCalled();
  });
});
