// Test-and-fix: when auto-verify finds a failing lint/test/build after the
// agent changed files, the failures go back to the agent as a new turn so it
// can fix what it broke. At most MAX_AUTO_FIX_ATTEMPTS times in a row.

/** Follow-up runs before Marven stops and leaves the failure to the user. */
export const MAX_AUTO_FIX_ATTEMPTS = 2;

/** Most of one command's output sent back (its end, where errors usually are). */
const PER_COMMAND_CHARS = 3_000;
/** Most of all outputs together. */
const TOTAL_CHARS = 9_000;

/** Whether a run_command result (as the verify route reports it) failed. */
export function verifyCommandFailed(output: string): boolean {
  return (
    /\[exit code:\s*[1-9]\d*\]/.test(output) ||
    output.startsWith("Command failed to start:") ||
    /\[killed: timed out after \d+ms\]/.test(output)
  );
}

export interface VerifyFailure {
  command: string;
  output: string;
}

function tail(text: string, max: number): string {
  if (text.length <= max) return text;
  return `[…${text.length - max} earlier characters cut]\n${text.slice(-max)}`;
}

/** The message sent to the agent for a fix attempt (1-based). */
export function buildAutoFixPrompt(failures: VerifyFailure[], attempt: number, max = MAX_AUTO_FIX_ATTEMPTS): string {
  let budget = TOTAL_CHARS;
  const blocks: string[] = [];
  for (const f of failures) {
    const room = Math.max(500, Math.min(PER_COMMAND_CHARS, budget));
    const out = tail(f.output.trim(), room);
    budget -= out.length;
    blocks.push(`$ ${f.command}\n\`\`\`\n${out}\n\`\`\``);
    if (budget <= 0) break;
  }
  return [
    `Auto-fix (attempt ${attempt} of ${max}): after your changes, ${failures.length === 1 ? "this check fails" : "these checks fail"}:`,
    "",
    blocks.join("\n\n"),
    "",
    "Find the cause and fix it. Don't weaken, skip or delete tests to make them pass unless a test itself is wrong. If it can't be fixed, or the failure has nothing to do with your changes, stop and say why.",
  ].join("\n");
}

/** Whether a user message is one of Marven's auto-fix turns, and which attempt. */
export function autoFixAttemptOf(content: string): number | null {
  const m = /^Auto-fix \(attempt (\d+) of \d+\):/.exec(content);
  return m ? Number(m[1]) : null;
}
