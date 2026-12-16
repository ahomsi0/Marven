import type { ApprovalScope } from "@/types";

export interface ScopedAnswer {
  accept: boolean;
  scope: ApprovalScope;
}

type Resolver = (answer: ScopedAnswer) => void;

interface Pending {
  resolve: Resolver;
  timer: ReturnType<typeof setTimeout>;
}

// Store on globalThis so the same Map is shared even if Next.js re-imports
// this module (HMR, multiple route bundles, etc.). Without this the stream
// route and the approve route can end up with separate Map instances, causing
// hasPending() to always return false and silently dropping approvals.
const g = globalThis as typeof globalThis & { __marvenPending?: Map<string, Pending> };
if (!g.__marvenPending) g.__marvenPending = new Map();
const pending = g.__marvenPending;

// Call ids whose approval ran out of time (not declined by the user). Kept
// small: only the last few matter, to word the refusal the model sees.
const timedOut = new Set<string>();
function markTimedOut(callId: string): void {
  timedOut.add(callId);
  if (timedOut.size > 200) timedOut.delete(timedOut.values().next().value as string);
}

/** Whether `callId`'s approval was refused because nobody answered in time. */
export function approvalTimedOut(callId: string): boolean {
  return timedOut.has(callId);
}

/**
 * An approval that also says how far it reaches: "once", or "site" (this
 * site for the rest of the run, for browser actions). Rejected on timeout,
 * and at once when `signal` aborts (Stop), so a stopped run doesn't wait out
 * the timeout behind an approval card nobody will answer.
 */
export function registerScopedApproval(
  callId: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<ScopedAnswer> {
  return new Promise((resolve) => {
    // Clean up any prior registration for this callId
    const existing = pending.get(callId);
    if (existing) {
      clearTimeout(existing.timer);
      existing.resolve({ accept: false, scope: "once" });
      pending.delete(callId);
    }
    const deny = () => {
      const entry = pending.get(callId);
      if (entry?.resolve !== settle) return;
      signal?.removeEventListener("abort", deny);
      clearTimeout(entry.timer);
      pending.delete(callId);
      resolve({ accept: false, scope: "once" });
    };
    const settle: Resolver = (answer) => {
      signal?.removeEventListener("abort", deny);
      resolve(answer);
    };
    if (signal?.aborted) {
      resolve({ accept: false, scope: "once" });
      return;
    }
    const timer = setTimeout(() => {
      if (pending.get(callId)?.resolve === settle) markTimedOut(callId);
      deny();
    }, timeoutMs);
    pending.set(callId, { resolve: settle, timer });
    signal?.addEventListener("abort", deny, { once: true });
  });
}

export function registerApproval(callId: string, timeoutMs: number, signal?: AbortSignal): Promise<boolean> {
  return registerScopedApproval(callId, timeoutMs, signal).then((answer) => answer.accept);
}

export function resolveApproval(callId: string, accept: boolean, scope: ApprovalScope = "once"): boolean {
  const entry = pending.get(callId);
  if (!entry) return false;
  clearTimeout(entry.timer);
  pending.delete(callId);
  entry.resolve({ accept, scope });
  return true;
}

export function hasPending(callId: string): boolean {
  return pending.has(callId);
}
