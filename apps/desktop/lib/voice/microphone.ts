"use client";

// Which microphone Marven and Mini Me listen with. Kept in localStorage, which
// both windows share: a device id only means something on this computer, so it
// doesn't belong in the settings that are backed up.

const KEY = "marven-microphone";
const CHANGED = "marven:microphone-changed";

export interface Microphone {
  id: string;
  label: string;
}

/** The chosen microphone; null: whatever the system uses. */
export function getMicrophone(): Microphone | null {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return value && typeof value.id === "string" && value.id ? { id: value.id, label: String(value.label ?? "") } : null;
  } catch {
    return null;
  }
}

export function setMicrophone(mic: Microphone | null): void {
  try {
    if (mic) localStorage.setItem(KEY, JSON.stringify(mic));
    else localStorage.removeItem(KEY);
  } catch {
    /* storage unavailable: the choice just isn't remembered */
  }
  window.dispatchEvent(new Event(CHANGED));
}

/** Another microphone was chosen, here or in Marven's other window, or one was plugged in or out. */
export function onMicrophonesChanged(cb: () => void): () => void {
  const onStorage = (e: StorageEvent) => { if (e.key === KEY || e.key === null) cb(); };
  const devices = navigator.mediaDevices;
  window.addEventListener(CHANGED, cb);
  window.addEventListener("storage", onStorage);
  devices?.addEventListener?.("devicechange", cb);
  return () => {
    window.removeEventListener(CHANGED, cb);
    window.removeEventListener("storage", onStorage);
    devices?.removeEventListener?.("devicechange", cb);
  };
}

// Extra entries that stand for one of the others: "default" everywhere,
// "communications" (the microphone for calls) on Windows.
const ALIASES = new Set(["default", "communications"]);

/** The connected microphones, and the name of the one the system uses ("" when unknown). */
export async function listMicrophones(): Promise<{ list: Microphone[]; systemName: string }> {
  const all = (await navigator.mediaDevices?.enumerateDevices?.() ?? []).filter((d) => d.kind === "audioinput" && d.deviceId);
  const real = all.filter((d) => !ALIASES.has(d.deviceId));
  const system = all.find((d) => d.deviceId === "default");
  // Its label is "Default - <name>", with the first word in the system's language.
  const named = system && real.find((d) => d.label && system.label.endsWith(d.label));
  return {
    list: real.map((d) => ({ id: d.deviceId, label: d.label })),
    systemName: named?.label ?? system?.label ?? (real.length === 1 ? real[0].label : ""),
  };
}

/** The chosen microphone among the connected ones. Its id can change (another USB port), so the name counts too. */
export function findMicrophone(chosen: Microphone | null, list: Microphone[]): Microphone | null {
  if (!chosen) return null;
  const byId = list.find((m) => m.id === chosen.id);
  if (byId) return byId;
  const byName = chosen.label ? list.filter((m) => m.label === chosen.label) : [];
  return byName.length === 1 ? byName[0] : null;
}

/**
 * The microphone to open now. `id` is "" for the system's, also while the chosen
 * one isn't connected; `key` also changes when the system's becomes another one.
 */
export async function microphoneToUse(): Promise<{ id: string; key: string; connected: boolean }> {
  const all = (await navigator.mediaDevices?.enumerateDevices?.().catch(() => null))?.filter((d) => d.kind === "audioinput");
  if (!all) return { id: "", key: "", connected: true }; // it doesn't say: try
  const chosen = findMicrophone(getMicrophone(), all.filter((d) => d.deviceId && !ALIASES.has(d.deviceId)).map((d) => ({ id: d.deviceId, label: d.label })));
  const system = all.find((d) => d.deviceId === "default");
  return {
    id: chosen?.id ?? "",
    key: chosen?.id ?? `system ${system?.groupId ?? ""} ${system?.label ?? ""}`,
    connected: all.length > 0,
  };
}

export async function openMicrophone(): Promise<{ stream: MediaStream; key: string }> {
  const { id, key } = await microphoneToUse();
  if (id) {
    try {
      return { stream: await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: id } } }), key };
    } catch (err) {
      // Unplugged in the meantime. Anything else (blocked, in use) is for the user to know.
      const name = (err as { name?: string })?.name;
      if (name !== "OverconstrainedError" && name !== "NotFoundError") throw err;
    }
  }
  return { stream: await navigator.mediaDevices.getUserMedia({ audio: true }), key: id ? "" : key };
}

export type MicProblem = "denied" | "missing" | "busy" | "other";

export function micProblem(err: unknown): MicProblem {
  switch ((err as { name?: string })?.name) {
    case "NotAllowedError":
    case "SecurityError":
      return "denied";
    case "NotFoundError":
    case "OverconstrainedError":
      return "missing";
    // Windows: another app has it to itself, or its driver failed.
    case "NotReadableError":
    case "AbortError":
      return "busy";
    default:
      return "other";
  }
}
