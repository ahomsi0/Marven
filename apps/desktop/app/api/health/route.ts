import { createHmac } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

// The Electron main process checks it is talking to its own embedded server by
// sending a random nonce and expecting HMAC-SHA256(MARVEN_HEALTH_TOKEN, nonce)
// back (electron/loopbackGuard.js). The secret itself is never sent, so a
// program squatting on the port learns nothing from the check.
export function GET(req: NextRequest) {
  const secret = process.env.MARVEN_HEALTH_TOKEN;
  const version = process.env.MARVEN_VERSION ?? process.env.npm_package_version ?? null;
  if (!secret) return NextResponse.json({ ok: true, service: "marven", version });
  const nonce = req.headers.get("x-marven-health-nonce");
  if (!nonce || !/^[0-9a-f]{64}$/.test(nonce)) {
    return NextResponse.json({ error: "Missing nonce" }, { status: 400 });
  }
  const proof = createHmac("sha256", secret).update(nonce).digest("hex");
  return NextResponse.json({ ok: true, service: "marven", version, proof });
}
