// Reads the text of a PDF on the server.
//
// pdf.js, inside pdf-parse, creates a DOMMatrix while it loads. Browsers have
// that class; in Node it comes from @napi-rs/canvas, a large native package
// Marven doesn't ship because only drawing pages needs it. Empty stand-ins let
// pdf.js load, and reading text never uses them.

type Globals = Record<string, unknown>;

function addDrawingStandIns() {
  const g = globalThis as unknown as Globals;
  for (const name of ["DOMMatrix", "ImageData", "Path2D"]) {
    g[name] ??= class {};
  }
}

export async function pdfText(data: Uint8Array): Promise<string> {
  addDrawingStandIns();
  const { PDFParse } = await import("pdf-parse");
  // pdf.js takes over the buffer it is given, so it gets its own copy.
  const parser = new PDFParse({ data: new Uint8Array(data) });
  try {
    // By default every page ends with a "-- 1 of 3 --" line.
    const { text } = await parser.getText({ pageJoiner: "" });
    return text.trim();
  } finally {
    await parser.destroy();
  }
}
