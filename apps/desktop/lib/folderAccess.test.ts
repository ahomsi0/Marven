// @vitest-environment jsdom
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effectiveAgentSafetyProfile } from "./agent/serverSafetyProfile";
import { folderAccess, readFolderAccessSettings, saveFolderAccess } from "./folderAccess";
import { setWorkspaceTrusted } from "./workspaceTrust";

let stored: Record<string, unknown>;
const level = async (root: string) => folderAccess(await readFolderAccessSettings(), root);

beforeEach(() => {
  stored = {};
  (window as unknown as { marvenElectron?: unknown }).marvenElectron = {
    getSettings: async () => ({ agentSafetyProfile: "ask-before-write", ...stored }),
    saveSettings: async (patch: Record<string, unknown>) => { stored = { ...stored, ...patch }; },
  };
});
afterEach(() => {
  localStorage.clear();
  delete (window as unknown as { marvenElectron?: unknown }).marvenElectron;
});

describe("what the agent may do in a folder", () => {
  it("starts read-only, and each folder keeps its own choice", async () => {
    expect(await level("/a")).toBe("read-only");
    await saveFolderAccess("/a", "trusted");
    await saveFolderAccess("/b", "ask-before-write");
    expect([await level("/a"), await level("/b"), await level("/c")]).toEqual(["trusted", "ask-before-write", "read-only"]);
  });

  it("keeps what older versions allowed, and choosing for one folder changes no other", async () => {
    stored = { agentSafetyProfile: "trusted" };
    setWorkspaceTrusted("/old", true);
    setWorkspaceTrusted("/other", true);
    expect(await level("/old")).toBe("trusted");
    await saveFolderAccess("/new", "ask-before-write");
    expect([await level("/old"), await level("/other")]).toEqual(["trusted", "trusted"]);
    // Mini Me allows its new folders without a choice of the user's: never more than asking.
    setWorkspaceTrusted("/mini", true);
    expect(await level("/mini")).toBe("ask-before-write");
  });

  it("still asks before writing where the old switch said so, until the user chooses", async () => {
    stored = { agentSafetyProfile: "trusted" };
    localStorage.setItem("agentRequireWriteApproval", "true");
    setWorkspaceTrusted("/old", true);
    expect(await level("/old")).toBe("ask-before-write");
    await saveFolderAccess("/old", "trusted");
    expect(await level("/old")).toBe("trusted");
  });

  it("lifts the old read-only-everywhere setting without opening other folders", async () => {
    stored = { agentSafetyProfile: "read-only" };
    setWorkspaceTrusted("/other", true);
    await saveFolderAccess("/a", "ask-before-write");
    expect(stored.agentSafetyProfile).toBe("ask-before-write");
    expect(await level("/other")).toBe("read-only");
  });

  it("changes nothing when the choice can't be saved", async () => {
    (window as unknown as { marvenElectron: { saveSettings: unknown } }).marvenElectron.saveSettings = async () => { throw new Error("disk full"); };
    await expect(saveFolderAccess("/a", "trusted")).rejects.toThrow("disk full");
    expect(await level("/a")).toBe("read-only");
  });
});

describe("the server's own check", () => {
  let dir: string;
  const save = (settings: unknown) => writeFileSync(path.join(dir, "settings.json"), typeof settings === "string" ? settings : JSON.stringify(settings));
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "marven-access-"));
    vi.stubEnv("MARVEN_USER_DATA", dir);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  it("never allows more than the user saved for that folder", () => {
    save({ agentSafetyProfile: "trusted", agentFolderAccess: { "/full": "trusted", "/ask": "ask-before-write", "/read": "read-only", "/odd": "everything" } });
    const asked = (root: string) => effectiveAgentSafetyProfile("trusted", root);
    expect(["/full", "/ask", "/read", "/odd", "/unknown", "/constructor"].map(asked)).toEqual([
      "trusted", "ask-before-write", "read-only", "read-only", "ask-before-write", "ask-before-write",
    ]);
    expect(effectiveAgentSafetyProfile("read-only", "/full")).toBe("read-only");
    // The same folder spelled differently.
    save({ agentFolderAccess: { "/w/app/": "read-only", "/w/other/../app": "trusted" } });
    expect(asked("/w/app")).toBe("read-only");
  });

  it("follows the old setting until a choice is saved, and asks when settings can't be read", () => {
    save({ agentSafetyProfile: "trusted" });
    expect(effectiveAgentSafetyProfile("trusted", "/a")).toBe("trusted");
    save({ agentSafetyProfile: "read-only" });
    expect(effectiveAgentSafetyProfile("trusted", "/a")).toBe("read-only");
    save("{ damaged");
    expect(effectiveAgentSafetyProfile("trusted", "/a")).toBe("ask-before-write");
  });
});
