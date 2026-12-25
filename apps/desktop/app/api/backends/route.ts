import { NextResponse } from "next/server";
import { findLocalServers } from "@/lib/localServers";

export const dynamic = "force-dynamic";

/** Which AI apps are running on this computer, for the first-time setup. */
export async function GET() {
  return NextResponse.json({ servers: await findLocalServers() });
}
