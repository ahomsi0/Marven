import { describe, expect, it } from "vitest";
import { toolPath } from "./toolPath";

describe("PATH for the programs Marven starts", () => {
  it("leaves Windows' own PATH alone", () => {
    const PATH = "C:\\Windows\\system32;C:\\Program Files\\nodejs\\";
    expect(toolPath({ PATH, HOME: "C:\\Users\\me" }, "win32")).toBe(PATH);
  });

  it("adds the usual tool folders once, after what's already there", () => {
    const path = toolPath({ PATH: "/usr/bin:/usr/local/bin", HOME: "/home/me" }, "linux").split(":");
    expect(path.slice(0, 2)).toEqual(["/usr/bin", "/usr/local/bin"]);
    expect(path).toContain("/home/me/.cargo/bin");
    expect(path.filter((p) => p === "/usr/local/bin")).toHaveLength(1);
  });

  it("has no empty or relative folders without a PATH or home folder", () => {
    expect(toolPath({}, "darwin").split(":").every((p) => p.startsWith("/"))).toBe(true);
  });
});
