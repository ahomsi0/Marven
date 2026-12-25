import fs from "fs";
import path from "path";
import ignore, { type Ignore } from "ignore";

// These names are intentionally protected even when a repository's .gitignore
// does not list them. Indexed snippets can be sent to a cloud model as context,
// so accidental secret ingestion is a privacy boundary, not just an indexing
// preference.
const SECRET_PATH = /(^|\/)(\.env(?:\..*)?|\.npmrc|\.pypirc|\.netrc|credentials?\.(?:json|ya?ml)|secrets?\.(?:json|ya?ml)|service-account[^/]*\.json|id_[^/]+|[^/]+\.(?:pem|key|p12|pfx|jks|kdbx))$/i;

export function isSensitivePath(relativePath: string): boolean {
  return SECRET_PATH.test(relativePath.replaceAll(path.sep, "/"));
}

function normalizePattern(pattern: string): string {
  return pattern.trim().replaceAll("\\", "/");
}

export interface WorkspaceExclusions {
  /** Top of the Git repository, or the workspace itself outside one. */
  base: string;
  /** The workspace's path inside `base`, "/"-separated ("" when they are the same folder). */
  prefix: string;
  /** Ignore rules by folder (relative to `base`), read when first needed. */
  rules: Map<string, Ignore | null>;
  custom: Ignore;
}

/** The nearest folder at or above `root` with a .git entry. */
function repositoryRoot(root: string): string | null {
  for (let dir = path.resolve(root); ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, ".git"))) return dir;
    if (path.dirname(dir) === dir) return null;
  }
}

function readIfThere(file: string): string {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

/** The rules one folder's .gitignore sets, plus the repository's private ones at the top. */
function rulesFor(dir: string, exclusions: WorkspaceExclusions): Ignore | null {
  const known = exclusions.rules.get(dir);
  if (known !== undefined) return known;
  const text = [
    dir ? "" : readIfThere(path.join(exclusions.base, ".git", "info", "exclude")),
    readIfThere(path.join(exclusions.base, dir, ".gitignore")),
  ].join("\n");
  const rules = text.trim() ? ignore().add(text) : null;
  exclusions.rules.set(dir, rules);
  return rules;
}

/**
 * Whether Git would ignore this path (relative to `base`). As Git does it:
 * every .gitignore from the top of the repository down to the file counts, a
 * deeper one wins, and nothing inside an ignored folder comes back.
 */
function gitIgnores(rel: string, isDirectory: boolean, exclusions: WorkspaceExclusions): boolean {
  const parts = rel.split("/");
  for (let end = 1; end <= parts.length; end++) {
    const slash = end < parts.length || isDirectory ? "/" : "";
    for (let depth = end - 1; depth >= 0; depth--) {
      const rules = rulesFor(parts.slice(0, depth).join("/"), exclusions);
      if (!rules) continue;
      const verdict = rules.test(parts.slice(depth, end).join("/") + slash);
      if (verdict.ignored) return true;
      if (verdict.unignored) break;
    }
  }
  return false;
}

export async function loadWorkspaceExclusions(
  root: string,
  customPatterns: string[] = [],
): Promise<WorkspaceExclusions> {
  const custom = ignore();
  custom.add(customPatterns.map(normalizePattern).filter(Boolean));
  // The open folder can be part of a larger repository, whose rules cover it.
  const base = repositoryRoot(root) ?? path.resolve(root);
  const prefix = path.relative(base, path.resolve(root)).replaceAll(path.sep, "/");
  return { base, prefix, rules: new Map(), custom };
}

export function shouldExclude(
  relativePath: string,
  isDirectory: boolean,
  exclusions: WorkspaceExclusions,
): boolean {
  const rel = relativePath.replaceAll(path.sep, "/");
  if (!rel || isSensitivePath(rel)) return true;
  if (exclusions.custom.ignores(rel) || exclusions.custom.ignores(isDirectory ? `${rel}/` : rel)) return true;
  if (isDirectory && (rel === ".git" || rel.startsWith(".git/"))) return true;
  return gitIgnores(exclusions.prefix ? `${exclusions.prefix}/${rel}` : rel, isDirectory, exclusions);
}
