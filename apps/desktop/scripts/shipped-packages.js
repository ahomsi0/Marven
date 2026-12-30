/**
 * Which npm packages reach the people who install Marven.
 *
 * `dependencies` holds only what electron/ loads at run time: electron-builder
 * copies those (and what they need) into the app. Everything the pages and the
 * local server use is in `devDependencies`, because `next build` already puts
 * it inside .next/standalone, which after-pack.js copies; listing it as a
 * dependency would ship it twice.
 *
 * So `npm audit --omit=dev` would miss most of what ships. This checks every
 * package except the ones only used to build and test:
 *   node scripts/shipped-packages.js      (used by the CI workflows)
 */
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

// Never part of the app. Anything not listed here counts as shipped.
const BUILD_ONLY = new Set([
  "@electron/rebuild",
  "@tailwindcss/postcss",
  "autoprefixer",
  "concurrently",
  "cross-env",
  "electron-builder",
  "jsdom",
  "postcss",
  "sharp",
  "tailwindcss",
  "typescript",
  "vitest",
  "wait-on",
]);

// Some packages that ship ask for these, but next.config.ts keeps them out.
const LEFT_OUT = new Set(["sharp", "typescript"]);

const isBuildOnly = (name) => BUILD_ONLY.has(name) || name.startsWith("@types/");

/** The lock file entry `name` resolves to when required from the package at `from`. */
function resolve(packages, from, name) {
  for (let dir = from; ; ) {
    const candidate = `${dir ? `${dir}/` : ""}node_modules/${name}`;
    if (packages[candidate]) return candidate;
    if (!dir) return null;
    const up = dir.lastIndexOf("/node_modules/");
    dir = up === -1 ? "" : dir.slice(0, up);
  }
}

/** Lock file paths ("node_modules/…") of every package that ships. */
function shippedPackages(lock) {
  const packages = lock.packages;
  const root = packages[""];
  const seen = new Set();
  const queue = [];
  const add = (from, names) => {
    for (const name of names) {
      const found = resolve(packages, from, name);
      if (found && !seen.has(found)) {
        seen.add(found);
        queue.push(found);
      }
    }
  };
  add("", Object.keys({ ...root.dependencies, ...root.devDependencies }).filter((name) => !isBuildOnly(name)));
  while (queue.length > 0) {
    const at = queue.pop();
    const entry = packages[at];
    // `electron` ships as the app itself; its npm dependencies only download it.
    if (at === "node_modules/electron") continue;
    add(at, Object.keys({ ...entry.dependencies, ...entry.optionalDependencies, ...entry.peerDependencies })
      .filter((name) => !entry.peerDependenciesMeta?.[name]?.optional && !LEFT_OUT.has(name)));
  }
  return seen;
}

/**
 * The vulnerable packages in an `npm audit --json` report that ship. npm also
 * lists packages that only depend on a vulnerable one (`via` holds its name, not
 * an advisory); one that ships has an entry of its own, so those are skipped.
 */
function shippedVulnerabilities(report, shipped) {
  return Object.values(report.vulnerabilities)
    .filter((v) => v.via.some((cause) => typeof cause === "object"))
    .map((v) => ({ name: v.name, severity: v.severity, nodes: v.nodes.filter((node) => shipped.has(node)) }))
    .filter((v) => v.nodes.length > 0);
}

module.exports = { shippedPackages, shippedVulnerabilities };

if (require.main === module) {
  const root = path.join(__dirname, "..");
  const shipped = shippedPackages(JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf8")));
  // `npm audit` exits 1 when it finds anything, so go by its report instead.
  const audit = spawnSync("npm audit --json", { cwd: root, encoding: "utf8", shell: true, maxBuffer: 64 * 1024 * 1024 });
  let report;
  try {
    report = JSON.parse(audit.stdout);
  } catch {
    report = null;
  }
  if (!report?.vulnerabilities) {
    console.error(`npm audit gave no report:\n${audit.stdout}\n${audit.stderr}`);
    process.exit(1);
  }
  const found = shippedVulnerabilities(report, shipped);
  for (const v of found) console.error(`- ${v.name} (${v.severity}): ${v.nodes.join(", ")}`);
  if (found.length > 0) {
    console.error(`${found.length} vulnerable package(s) would ship with Marven.`);
    process.exit(1);
  }
  const others = Object.keys(report.vulnerabilities).length;
  console.log(`No known vulnerabilities in the ${shipped.size} packages that ship` + (others ? ` (${others} in build and test tools).` : "."));
}
