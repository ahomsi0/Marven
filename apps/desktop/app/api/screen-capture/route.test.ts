import { execFileSync } from "child_process";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { afterEach, expect, it, vi } from "vitest";
import { POST } from "./route";

const g = globalThis as { __marvenScreenAccess?: () => string };
afterEach(() => {
  delete g.__marvenScreenAccess;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

// A stand-in for screencapture: tests must not photograph a real screen.
it.runIf(process.platform === "darwin")("hands back a smaller JPEG, keeps no file and sends nothing", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "marven-screen-"));
  const icon = path.resolve("public/icon.png");
  const source = path.join(dir, "big.jpg");
  execFileSync("sips", ["-s", "format", "jpeg", "-z", "1800", "3000", await fs.access(icon).then(() => icon, () => "/System/Library/CoreServices/DefaultDesktop.heic"), "--out", source], { stdio: "pipe" });
  await fs.writeFile(path.join(dir, "screencapture"), `#!/bin/sh\nfor last; do :; done\necho "$last" > "${dir}/target"\ncp "${source}" "$last"\n`, { mode: 0o755 });
  vi.stubEnv("PATH", `${dir}:${process.env.PATH}`);
  const fetchSpy = vi.fn();
  vi.stubGlobal("fetch", fetchSpy);
  try {
    const { image } = await (await POST()).json();
    expect(image).toMatchObject({ mimeType: "image/jpeg", name: "screen.jpg" });
    const out = path.join(dir, "out.jpg");
    await fs.writeFile(out, Buffer.from(image.base64.split(",")[1], "base64"));
    expect(execFileSync("sips", ["-g", "pixelWidth", out], { encoding: "utf8" })).toContain("2000");
    await expect(fs.access((await fs.readFile(path.join(dir, "target"), "utf8")).trim())).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

it.runIf(process.platform === "darwin")("asks for permission when macOS hasn't given it", async () => {
  g.__marvenScreenAccess = () => "denied";
  expect((await POST()).status).toBe(403);
});
