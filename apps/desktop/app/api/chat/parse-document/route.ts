import { NextRequest, NextResponse } from "next/server";
import { pdfText } from "@/lib/parsePdf";

// Buffering the whole upload unbounded would let one huge POST exhaust the
// server's memory. 25MB is far above any real document.
const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;

export async function POST(req: NextRequest) {
  const formData = await req.formData();
  const file = formData.get("file") as File | null;
  if (!file) return NextResponse.json({ error: "No file" }, { status: 400 });
  if (file.size > MAX_DOCUMENT_BYTES) {
    return NextResponse.json(
      { error: `File too large (${Math.round(file.size / 1024 / 1024)}MB). Limit is 25MB.` },
      { status: 413 },
    );
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const mimeType = file.type;

  try {
    if (mimeType === "application/pdf") {
      const text = await pdfText(buffer);
      // A scan, for example: attaching it blank would leave the model guessing.
      if (!text) return NextResponse.json({ error: "This PDF has no text to read" }, { status: 422 });
      return NextResponse.json({ text });
    }

    if (
      mimeType ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    ) {
      const mammoth =
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        require("mammoth");
      const result = await mammoth.extractRawText({ buffer });
      return NextResponse.json({ text: result.value.trim() });
    }

    return NextResponse.json(
      { error: "Unsupported file type" },
      { status: 415 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Parse failed" },
      { status: 500 }
    );
  }
}
