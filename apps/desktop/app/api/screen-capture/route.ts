import { NextResponse } from "next/server";
import fs from "fs/promises";
import os from "os";
import path from "path";
import crypto from "crypto";
import { execFileSanitized } from "@/lib/agent/sanitizedEnv";
import type { ImageAttachment } from "@/types";

/** Longest side of the picture: enough to read text, small enough for every provider's image limit. */
const MAX_SIDE = "2000";

/**
 * Takes a picture of the main screen and hands it back to the app. It goes
 * nowhere else from here: the chat asks the user first, then sends it to the
 * model they chose like any attached image.
 */
export async function POST() {
  if (process.platform !== "darwin") {
    return NextResponse.json({ error: "Reading the screen is only available on macOS for now." }, { status: 400 });
  }
  // Without Screen Recording permission macOS hands back a picture of the
  // desktop with no windows on it, and the answer described that instead.
  const screenAccess = (globalThis as { __marvenScreenAccess?: () => string }).__marvenScreenAccess?.();
  if (screenAccess && screenAccess !== "granted") {
    return NextResponse.json(
      {
        error:
          "Marven needs Screen Recording permission to see your screen. Turn it on in System Settings → Privacy & Security → Screen Recording, then restart Marven.",
        permission: "screen",
      },
      { status: 403 },
    );
  }

  // Unpredictable per-request filename — a fixed /tmp path let any local user
  // pre-create/symlink the file or read screen contents between capture and
  // cleanup.
  const file = path.join(os.tmpdir(), `marven_screen_${crypto.randomBytes(8).toString("hex")}.jpg`);
  try {
    await execFileSanitized("screencapture", ["-x", "-t", "jpg", file]);
    await execFileSanitized("sips", ["-Z", MAX_SIDE, file]);
    const image: ImageAttachment = {
      base64: `data:image/jpeg;base64,${(await fs.readFile(file)).toString("base64")}`,
      mimeType: "image/jpeg",
      name: "screen.jpg",
    };
    return NextResponse.json({ image });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Unknown error" }, { status: 500 });
  } finally {
    await fs.rm(file, { force: true }).catch(() => {});
  }
}
