import fs from "fs";
import { builtinModules } from "module";
import path from "path";
import { describe, expect, it } from "vitest";
import { shippedPackages, shippedVulnerabilities } from "./shipped-packages";

const root = path.join(__dirname, "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const lock = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf8"));

/** Packages named in require() / import() / import … from in the app's own Electron code. */
function packagesLoadedByElectron(): Map<string, string> {
  const found = new Map<string, string>();
  const visit = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (/\.[cm]?js$/.test(entry.name) && !/\.test\./.test(entry.name)) {
        const code = fs.readFileSync(full, "utf8");
        for (const [, name] of code.matchAll(/(?:require\(|import\(|require\.resolve\(|\bfrom )\s*['"]([^'"./][^'"]*)['"]/g)) {
          const bare = name.replace(/^node:/, "");
          if (name === "electron" || builtinModules.includes(bare)) continue;
          found.set(name.split("/").slice(0, name.startsWith("@") ? 2 : 1).join("/"), path.relative(root, full));
        }
      }
    }
  };
  visit(path.join(root, "electron"));
  return found;
}

describe("what goes into the packaged app", () => {
  it("has every package electron/ loads in dependencies, or it would be missing once installed", () => {
    const loaded = packagesLoadedByElectron();
    expect([...loaded.keys()]).toContain("electron-updater");
    const missing = [...loaded].filter(([name]) => !pkg.dependencies[name]);
    expect(missing).toEqual([]);
  });

  it("has nothing else in dependencies, or it would ship twice", () => {
    const loaded = packagesLoadedByElectron();
    expect(Object.keys(pkg.dependencies).filter((name) => !loaded.has(name))).toEqual([]);
  });

  it("starts each platform's file list with a file to include", () => {
    // electron-builder packs the whole project when a list only has exclusions.
    for (const platform of ["mac", "win", "linux"]) {
      expect(pkg.build[platform].files[0]).not.toMatch(/^!/);
    }
  });
});

describe("the dependency audit", () => {
  const shipped = shippedPackages(lock);

  it("covers what the pages and the local server use, not the build tools", () => {
    for (const name of ["next", "react", "openai", "better-sqlite3", "sqlite-vec", "pdf-parse", "electron-updater", "electron"]) {
      expect(shipped).toContain(`node_modules/${name}`);
    }
    for (const name of ["vitest", "electron-builder", "concurrently"]) {
      expect(shipped).not.toContain(`node_modules/${name}`);
    }
  });

  it("reports only packages that ship", () => {
    const report = {
      vulnerabilities: {
        next: { name: "next", severity: "high", via: [{}], nodes: ["node_modules/next"] },
        vitest: { name: "vitest", severity: "critical", via: [{}], nodes: ["node_modules/vitest"] },
        // Only there because of a build tool it can use.
        openai: { name: "openai", severity: "high", via: ["sharp"], nodes: ["node_modules/openai"] },
      },
    };
    expect(shippedVulnerabilities(report, shipped)).toEqual([{ name: "next", severity: "high", nodes: ["node_modules/next"] }]);
  });

  it("follows a package to its own nested copy of a dependency", () => {
    const nested = shippedPackages({
      packages: {
        "": { devDependencies: { a: "1", vitest: "1" } },
        "node_modules/a": { dependencies: { b: "2" } },
        "node_modules/a/node_modules/b": { dependencies: { c: "1" } },
        "node_modules/b": {},
        "node_modules/c": {},
        "node_modules/vitest": { dependencies: { d: "1" } },
        "node_modules/d": {},
      },
    });
    expect([...nested].sort()).toEqual(["node_modules/a", "node_modules/a/node_modules/b", "node_modules/c"]);
  });
});
