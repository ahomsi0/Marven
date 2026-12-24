import { createHash } from "crypto";

/** Identifies a file's exact bytes, so a save can tell whether the file changed since it was read. */
export function fileVersion(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex").slice(0, 32);
}

/**
 * Whether the bytes survive being read as UTF-8 and written back. Images, PDFs
 * and files in other encodings don't: saving their decoded text would destroy them.
 */
export function isUtf8Text(bytes: Buffer): boolean {
  if (bytes.includes(0)) return false;
  return Buffer.from(bytes.toString("utf8"), "utf8").equals(bytes);
}
