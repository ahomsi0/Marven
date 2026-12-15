/**
 * Checks that the packaged Next.js server's better-sqlite3 actually loads in
 * Electron. The server runs inside Electron's main process, so the module must
 * be built for Electron's Node ABI. `npm test` rebuilds it for plain Node, and
 * `next build` copies whatever is in node_modules into the standalone server,
 * so a wrong order ships a module that fails to load: conversation storage and
 * the codebase index then break in installed copies without any visible error.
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
function verifyBetterSqlite(serverDir, electronBin = require("electron")) {
  const probe = runInElectron(electronBin, "process.exit(0)");
  if (probe.error || probe.status !== 0) {
    return { ok: null, reason: `Electron could not start on this machine (${probe.error?.message ?? `exit ${probe.status}`})` };
  }
  const mod = path.join(serverDir, "node_modules", "better-sqlite3");
  if (!fs.existsSync(mod)) {
    return { ok: false, reason: `better-sqlite3 is missing from ${serverDir}` };
  }
  const code = [
    `const Database = require(${JSON.stringify(mod)});`,
    `new Database(":memory:").prepare("select 1 as x").get();`,
    `console.log(process.versions.modules);`,
  ].join("\n");
  const r = runInElectron(electronBin, code);
  if (r.status === 0) return { ok: true, abi: r.stdout.trim() };
  const detail = (r.stderr || r.error?.message || "").trim().split("\n").slice(0, 6).join("\n");
  return { ok: false, reason: detail || `exit ${r.status}` };
}

module.exports = { verifyBetterSqlite };

if (require.main === module) {
  const dir = path.resolve(process.argv[2] ?? path.join(__dirname, "..", ".next", "standalone"));
  const result = verifyBetterSqlite(dir);
  if (result.ok === true) {
    console.log(`✓ better-sqlite3 loads in Electron (NODE_MODULE_VERSION ${result.abi}) from ${dir}`);
  } else if (result.ok === null) {
    console.warn(`! Could not check better-sqlite3: ${result.reason}`);
  } else {
    console.error(`✗ better-sqlite3 does not load in Electron from ${dir}:\n${result.reason}`);
    console.error("  Run `npm run rebuild:native` before `next build`.");
    process.exit(1);
  }
}
