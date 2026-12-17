const fs = require("fs");
const path = require("path");

const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8"));
const build = pkg.build || {};
const errors = [];
const warnings = [];
const allowUnsignedRelease = process.env.ALLOW_UNSIGNED_RELEASE === "true";

if (build.publish?.provider !== "github") errors.push("GitHub publishing is not configured.");
if (!build.mac?.entitlements || !fs.existsSync(path.join(__dirname, "..", build.mac.entitlements))) {
  errors.push("macOS entitlements file is missing.");
}
const fuses = build.electronFuses || {};
if (fuses.runAsNode !== false || fuses.enableNodeOptionsEnvironmentVariable !== false || fuses.enableNodeCliInspectArguments !== false) {
  errors.push("Electron fuses must turn off runAsNode, NODE_OPTIONS and --inspect (build.electronFuses).");
}
if (fuses.resetAdHocDarwinSignature !== true) {
  errors.push("build.electronFuses.resetAdHocDarwinSignature must be true, or unsigned Apple Silicon builds won't launch.");
}
if (process.env.GITHUB_REF?.startsWith("refs/tags/v")) {
  const tagVersion = process.env.GITHUB_REF.slice("refs/tags/v".length);
  if (tagVersion !== pkg.version) {
    errors.push(`Tag v${tagVersion} does not match package.json version ${pkg.version}.`);
  }
}
// In CI the workflow says which signing secrets exist (HAS_* = "true"/"false")
// without handing the secrets to this step.
const hasSecret = (flag, ...envs) => process.env[flag] === "true" || envs.some((e) => !!process.env[e]);
if (process.env.CI === "true" && process.env.GITHUB_REF?.startsWith("refs/tags/v")) {
  if (process.platform === "darwin" && hasSecret("HAS_MAC_SIGNING", "CSC_LINK", "CSC_NAME")
      && !hasSecret("HAS_MAC_NOTARIZATION", "APPLE_ID")) {
    errors.push("macOS signing is set up but notarization isn't: add APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID, or Gatekeeper will still block the app.");
  }
  if (process.platform === "darwin" && !hasSecret("HAS_MAC_SIGNING", "CSC_LINK", "CSC_NAME")) {
    const message = "macOS release will be unsigned because CSC_LINK/CSC_NAME is not configured.";
    if (allowUnsignedRelease) warnings.push(message);
    else errors.push("macOS release builds require CSC_LINK or CSC_NAME for Developer ID signing.");
  }
  if (process.platform === "win32" && !hasSecret("HAS_WIN_SIGNING", "WIN_CSC_LINK")) {
    const message = "Windows release will be unsigned because WIN_CSC_LINK is not configured.";
    if (allowUnsignedRelease) warnings.push(message);
    else errors.push("Windows release builds require WIN_CSC_LINK for code signing.");
  }
}

if (errors.length) {
  console.error("Release configuration is incomplete:");
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

for (const warning of warnings) console.warn(`WARNING: ${warning}`);
console.log("Release configuration checks passed.");
