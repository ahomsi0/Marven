import { execFile } from "child_process";
import { sanitizedChildEnv } from "./sanitizedEnv";

/** Commits run the project's hooks and pushes use the network, so they get longer than the rest. */
export const SLOW_GIT_MS = 180_000;

export function runGit(args: string[], cwd: string, timeout = 15_000): Promise<string> {
  return new Promise((resolve) => {
    execFile("git", args, { cwd, timeout, maxBuffer: 4 * 1024 * 1024, env: sanitizedChildEnv({ GIT_TERMINAL_PROMPT: "0" }) }, (err, stdout, stderr) => {
      if (err) {
        const anyErr = err as NodeJS.ErrnoException;
        if (anyErr.code === "ENOENT") {
          resolve("Git is not installed or not in PATH.");
          return;
        }
        if (err.killed && !anyErr.code) {
          resolve(`Git error: stopped after ${timeout / 1000} seconds without finishing.`);
          return;
        }
        // A commit hook can explain itself on either one.
        const text = [stderr, stdout].map((out) => String(out ?? "").trim()).filter(Boolean).join("\n") || err.message;
        if (/not a git repository/i.test(text)) {
          resolve("Not a git repository.");
          return;
        }
        resolve(`Git error: ${text}`);
        return;
      }
      // Only the end: a status line can start with a space that means something.
      resolve(stdout.toString().trimEnd());
    });
  });
}

/** Whether runGit's answer is one of its failure messages rather than git's output. */
export function gitFailed(output: string): boolean {
  return /^(Git error:|Not a git repository\.|Git is not installed)/.test(output);
}
