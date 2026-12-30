import { describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";
import { POST } from "./route";

// The first PDF loads pdf.js, which took 7 s on GitHub's Windows machine.
vi.setConfig({ testTimeout: 30_000 });

/** A PDF with one line of text on each page. */
const pdf = (...pages: string[]) => pdfWith("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", pages.map((text) => `(${text})`));

/** The same with any font; `pages` are PDF strings, "(…)" or "<hex>". */
function pdfWith(font: string, pages: string[]): Uint8Array<ArrayBuffer> {
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`,
    font,
    ...pages.flatMap((text, i) => {
      const stream = `BT /F1 24 Tf 72 700 Td ${text} Tj ET`;
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
        `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
      ];
    }),
  ];
  let out = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

const attach = (data: Uint8Array<ArrayBuffer>, type = "application/pdf") => {
  const form = new FormData();
  form.append("file", new File([data], "a.pdf", { type }));
  return POST(new Request("http://x/api/chat/parse-document", { method: "POST", body: form }) as NextRequest);
};

describe("reading an attached PDF", () => {
  it("gives the text of every page, without page markers", async () => {
    const res = await attach(pdf("Hello Marven", "Second page"));
    expect(res.status).toBe(200);
    const { text } = await res.json();
    expect(text.split(/\s*\n\s*/)).toEqual(["Hello Marven", "Second page"]);
  });

  it("reads Chinese text whose font only names its character table", async () => {
    const font =
      "<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [<< /Type /Font " +
      "/Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 2 >> " +
      "/FontDescriptor << /Type /FontDescriptor /FontName /STSong-Light /Flags 6 /FontBBox [-25 -254 1000 880] /ItalicAngle 0 " +
      "/Ascent 880 /Descent -120 /CapHeight 880 /StemV 93 >> >>] >>";
    const res = await attach(pdfWith(font, ["<4F60597D4E16754C>"]));
    expect((await res.json()).text).toBe("你好世界");
  });

  it("lets the rest of the app run between pages", async () => {
    let turns = 0;
    let reading = true;
    const tick = () => { turns++; if (reading) setImmediate(tick); };
    const done = attach(pdf(...Array.from({ length: 30 }, (_, i) => `Page ${i + 1}`)));
    setImmediate(tick);
    const { text } = await (await done).json();
    reading = false;
    expect(text.split("\n\n")).toHaveLength(30);
    expect(turns).toBeGreaterThanOrEqual(29);
  });

  it("refuses one without any text instead of attaching it blank", async () => {
    expect((await attach(pdf(""))).status).toBe(422);
  });

  it("reads several at the same time", async () => {
    const texts = await Promise.all(["One", "Two", "Three"].map(async (t) => (await (await attach(pdf(t))).json()).text));
    expect(texts).toEqual(["One", "Two", "Three"]);
  });

  it("says so when the file isn't a readable PDF", async () => {
    const res = await attach(new TextEncoder().encode("not a pdf"));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBeTruthy();
  });
});
