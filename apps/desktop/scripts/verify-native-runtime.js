/**
 * Checks that the packaged Next.js server's SQLite (better-sqlite3 and the
 * sqlite-vec extension) actually loads in Electron, and that its PDF reader is
 * complete. The server runs inside Electron's main process, so the module must
 * be built for Electron's Node ABI. `npm test` rebuilds it for plain Node, and
 * `next build` copies whatever is in node_modules into the standalone server,
 * so a wrong order ships a module that fails to load: conversation storage and
 * the codebase index then break in installed copies without any visible error.
 *
 * sqlite-vec's native half is a package per platform. During a build it could
 * also be found in the project's own node_modules, further up from the output,
 * so where it was found is checked too: installed copies only have their own.
 *
 * Used by after-pack.js on the packaged output, and runnable by hand:
 *   node scripts/verify-native-runtime.js [serverDir]   (default .next/standalone)
 */
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

function runInElectron(electronBin, code) {
  return spawnSync(electronBin, ["-e", code], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    encoding: "utf8",
    timeout: 60_000,
  });
}

/**
 * @returns {{ ok: true, abi: string } | { ok: false, reason: string } | { ok: null, reason: string }}
 *   ok: null means Electron itself could not start here, so nothing was checked.
 */
function verifyServerModules(serverDir, electronBin = require("electron")) {
  const probe = runInElectron(electronBin, "process.exit(0)");
  if (probe.error || probe.status !== 0) {
    return { ok: null, reason: `Electron could not start on this machine (${probe.error?.message ?? `exit ${probe.status}`})` };
  }
  // Real path: on macOS a temporary folder is a link, and require() follows it.
  const modules = path.join(fs.existsSync(serverDir) ? fs.realpathSync(serverDir) : serverDir, "node_modules");
  // pdf.js finds these two by name, so nothing else notices when they're missing.
  for (const name of ["better-sqlite3", "sqlite-vec", "pdfjs-dist/legacy/build/pdf.worker.mjs", "pdfjs-dist/cmaps"]) {
    if (!fs.existsSync(path.join(modules, name))) {
      return { ok: false, reason: `${name} is missing from ${serverDir}` };
    }
  }
  const code = [
    `const Database = require(${JSON.stringify(path.join(modules, "better-sqlite3"))});`,
    `const vec = require(${JSON.stringify(path.join(modules, "sqlite-vec"))});`,
    `const db = new Database(":memory:");`,
    `db.prepare("select 1 as x").get();`,
    `const found = vec.getLoadablePath();`,
    `if (!found.startsWith(${JSON.stringify(modules + path.sep)})) throw new Error("sqlite-vec's native half isn't in the server; found " + found);`,
    `vec.load(db);`,
    `db.prepare("select vec_version()").get();`,
    `console.log(process.versions.modules);`,
  ].join("\n");
  const r = runInElectron(electronBin, code);
  if (r.status === 0) return { ok: true, abi: r.stdout.trim() };
  const detail = (r.stderr || r.error?.message || "").trim().split("\n").slice(0, 6).join("\n");
  return { ok: false, reason: detail || `exit ${r.status}` };
}

module.exports = { verifyServerModules };

if (require.main === module) {
  const dir = path.resolve(process.argv[2] ?? path.join(__dirname, "..", ".next", "standalone"));
  const result = verifyServerModules(dir);
  if (result.ok === true) {
    console.log(`✓ better-sqlite3 and sqlite-vec load in Electron (NODE_MODULE_VERSION ${result.abi}) from ${dir}`);
  } else if (result.ok === null) {
    console.warn(`! Could not check SQLite: ${result.reason}`);
  } else {
    console.error(`✗ SQLite does not load in Electron from ${dir}:\n${result.reason}`);
    console.error("  Run `npm run rebuild:native` before `next build`.");
    process.exit(1);
  }
}
