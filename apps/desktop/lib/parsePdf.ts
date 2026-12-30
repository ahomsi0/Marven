// Reads the text of a PDF on the server.
//
// pdf.js, inside pdf-parse, creates a DOMMatrix while it loads. Browsers have
// that class; in Node it comes from @napi-rs/canvas, a large native package
// Marven doesn't ship because only drawing pages needs it. Empty stand-ins let
// pdf.js load, and reading text never uses them.
import path from "path";

type Globals = Record<string, unknown>;

function addDrawingStandIns() {
  const g = globalThis as unknown as Globals;
  for (const name of ["DOMMatrix", "ImageData", "Path2D"]) {
    g[name] ??= class {};
  }
}

// Character tables many Chinese, Japanese and Korean PDFs refer to by name.
// Without them pdf.js leaves that text out and says nothing. The installed
// server runs from its own folder (server.js changes to it). pdf.js insists on
// a "/" at the end, on Windows too.
const cMapFolder = () => `${path.join(process.cwd(), "node_modules", "pdfjs-dist", "cmaps")}/`;

export async function pdfText(data: Uint8Array): Promise<string> {
  addDrawingStandIns();
  const { PDFParse } = await import("pdf-parse");
  // pdf.js takes over the buffer it is given, so it gets its own copy.
  const parser = new PDFParse({ data: new Uint8Array(data), cMapUrl: cMapFolder(), cMapPacked: true });
  // By default every page ends with a "-- 1 of 3 --" line.
  const read = (page: number) => parser.getText({ partial: [page], pageJoiner: "" });
  try {
    const first = await read(1);
    const pages = [first.text];
    // One page at a time with a pause between: the server shares the app's main
    // process, and reading a whole book in one go would freeze every window.
    for (let page = 2; page <= first.total; page++) {
      await new Promise((resolve) => setImmediate(resolve));
      pages.push((await read(page)).text);
    }
    return pages.map((text) => text.trim()).filter(Boolean).join("\n\n");
  } finally {
    await parser.destroy();
  }
}
