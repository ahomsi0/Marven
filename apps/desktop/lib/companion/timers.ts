// Mini Me's timers. Kept in localStorage by their end time, so they survive a
// restart: one that ran out while Marven was closed shows as ended when he is
// back. Pure, so it can be unit-tested.

export interface CompanionTimer {
  id: string;
  /** What it is for ("tea"), when the user said so. */
  name: string;
  /** How long it was set for. */
  ms: number;
  /** When it ends (ms since epoch). */
  endsAt: number;
}

export const TIMERS_KEY = "marven-companion-timers";
const MAX_TIMERS = 20;
const MAX_NAME = 40;

function isTimer(value: unknown): value is CompanionTimer {
  if (!value || typeof value !== "object") return false;
  const t = value as Record<string, unknown>;
  return typeof t.id === "string" && typeof t.name === "string" && Number.isFinite(t.ms) && (t.ms as number) > 0 && Number.isFinite(t.endsAt);
}

export function loadTimers(storage: Pick<Storage, "getItem">): CompanionTimer[] {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(TIMERS_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter(isTimer).slice(-MAX_TIMERS) : [];
  } catch {
    return [];
  }
}

export function saveTimers(storage: Pick<Storage, "setItem">, timers: CompanionTimer[]): void {
  try {
    storage.setItem(TIMERS_KEY, JSON.stringify(timers));
  } catch {
    /* quota errors are non-fatal */
  }
}

/** `timers` with one more, soonest first. */
export function addTimer(timers: CompanionTimer[], ms: number, name: string, now: number): CompanionTimer[] {
  const id = `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return [...timers, { id, name, ms, endsAt: now + ms }].sort((a, b) => a.endsAt - b.endsAt).slice(0, MAX_TIMERS);
}

/** "set a timer for 5 minutes for tea" → "Tea"; "" when no name was given. */
export function timerName(request: string): string {
  const m = /\d\s*(?:seconds?|secs?|minutes?|mins?|hours?|hrs?)\s*,?\s+(?:for|called|named|to)\s+(?:my\s+|the\s+)?(.+?)[\s.!]*$/i.exec(request);
  const name = (m?.[1] ?? "").replace(/\s+/g, " ").slice(0, MAX_NAME).trim();
  return name ? name[0].toUpperCase() + name.slice(1) : "";
}

/** The length in the largest unit that divides it evenly: 90 minutes stay 90 minutes. */
export function timerLength(ms: number): { unit: "hour" | "minute" | "second"; n: number } {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s % 3600 === 0) return { unit: "hour", n: s / 3600 };
  if (s % 60 === 0) return { unit: "minute", n: s / 60 };
  return { unit: "second", n: s };
}

/** "4:32", "1:04:32": what is left, rounded up so it never reads 0:00 while it runs. */
export function timeLeft(endsAt: number, now: number): string {
  const s = Math.max(0, Math.ceil((endsAt - now) / 1000));
  const two = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}
