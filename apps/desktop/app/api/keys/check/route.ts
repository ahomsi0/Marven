import { NextRequest, NextResponse } from "next/server";
import { checkKey, isKeyProvider } from "@/lib/providerKeys";

/** Whether a key the user just typed works, before it's saved. The key goes to its own provider only, and is never logged. */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { provider?: unknown; key?: unknown } | null;
  const key = typeof body?.key === "string" ? body.key.trim() : "";
  // Printable characters only: anything else can't be sent as a header.
  if (!isKeyProvider(body?.provider) || !key || key.length > 500) {
    return NextResponse.json({ error: "A provider and a key are needed." }, { status: 400 });
  }
  if (!/^[\x21-\x7e]+$/.test(key)) return NextResponse.json({ result: "wrong" });
  return NextResponse.json({ result: await checkKey(body.provider, key) });
}
