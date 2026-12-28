import type { ApprovalScope } from "@/types";

export interface ScopedAnswer {
  accept: boolean;
  scope: ApprovalScope;
}

type Resolver = (answer: ScopedAnswer) => void;

interface Pending {
  resolve: Resolver;
}

// Store on globalThis so the same Map is shared even if Next.js re-imports
// this module (HMR, multiple route bundles, etc.). Without this the stream
// route and the approve route can end up with separate Map instances, causing
// hasPending() to always return false and silently dropping approvals.
const g = globalThis as typeof globalThis & { __marvenPending?: Map<string, Pending> };
if (!g.__marvenPending) g.__marvenPending = new Map();
const pending = g.__marvenPending;

/**
 * An approval that also says how far it reaches: "once", "site" (this site
 * for the rest of the run, for browser actions) or "run" (this exact command
 * for the rest of the run). Waits for as long as it
 * takes: only an answer, or `signal` aborting (Stop, or the window going
 * away), ends it.
 */
export function registerScopedApproval(
  callId: string,
  signal?: AbortSignal,
): Promise<ScopedAnswer> {
  return new Promise((resolve) => {
    // Clean up any prior registration for this callId
    const existing = pending.get(callId);
    if (existing) {
      existing.resolve({ accept: false, scope: "once" });
      pending.delete(callId);
    }
    const deny = () => {
      const entry = pending.get(callId);
      if (entry?.resolve !== settle) return;
      signal?.removeEventListener("abort", deny);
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
    pending.set(callId, { resolve: settle });
    signal?.addEventListener("abort", deny, { once: true });
  });
}

export function registerApproval(callId: string, signal?: AbortSignal): Promise<boolean> {
  return registerScopedApproval(callId, signal).then((answer) => answer.accept);
}

export function resolveApproval(callId: string, accept: boolean, scope: ApprovalScope = "once"): boolean {
  const entry = pending.get(callId);
  if (!entry) return false;
  pending.delete(callId);
  entry.resolve({ accept, scope });
  return true;
}

export function hasPending(callId: string): boolean {
  return pending.has(callId);
}
