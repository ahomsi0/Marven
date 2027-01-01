import { expect, it } from "vitest";
import { allowMicrophone } from "./micPermission";

const APP = "http://localhost:47891";
type Check = (wc: unknown, permission: string, origin: string) => boolean;
type Ask = (wc: unknown, permission: string, answer: (ok: boolean) => void, details?: { requestingUrl?: string }) => void;
let check: Check;
let ask: Ask;
allowMicrophone({ setPermissionCheckHandler: (f: Check) => { check = f; }, setPermissionRequestHandler: (f: Ask) => { ask = f; } }, APP);
const page = (url: string) => ({ getURL: () => url });

it("Marven's own page may list and open microphones, however Electron writes its address", () => {
  expect(check(null, "media", `${APP}/`)).toBe(true);
  expect(check(null, "media", APP)).toBe(true);
  expect(check(page(`${APP}/companion`), "media", "")).toBe(true);
  ask(page(APP), "media", (ok) => expect(ok).toBe(true), { requestingUrl: `${APP}/` });
});

it("nobody else, and nothing but the microphone", () => {
  for (const origin of ["https://example.com/", "http://localhost:3000/", `${APP}.example.com/`, "nonsense"]) expect(check(null, "media", origin)).toBe(false);
  expect(check(null, "media", "")).toBe(false);
  expect(check(null, "geolocation", `${APP}/`)).toBe(false);
  ask(page("https://example.com"), "media", (ok) => expect(ok).toBe(false));
  ask(page(APP), "notifications", (ok) => expect(ok).toBe(false));
});
