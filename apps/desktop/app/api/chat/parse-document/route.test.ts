import { describe, expect, it } from "vitest";
import type { NextRequest } from "next/server";
import { POST } from "./route";

/** A PDF with one line of text on each page. */
function pdf(...pages: string[]): Uint8Array<ArrayBuffer> {
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...pages.flatMap((text, i) => {
      const stream = `BT /F1 24 Tf 72 700 Td (${text}) Tj ET`;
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
