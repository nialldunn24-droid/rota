/**
 * A deliberately small PDF 1.4 writer for one-page text documents (receipts).
 * Uses the standard Helvetica fonts (no embedding) and WinAnsi encoding, so
 * "£" is written as byte 0xA3. No dependencies; output is deterministic.
 */
export type PdfLine = { text: string; x: number; y: number; size?: number; bold?: boolean; color?: [number, number, number] };
export type PdfRule = { x1: number; y1: number; x2: number; y2: number; width?: number };

function esc(s: string): string {
  // Keep to WinAnsi: replace anything outside Latin-1 with "?".
  let out = "";
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (ch === "(" || ch === ")" || ch === "\\") out += "\\" + ch;
    else if (c === 0x2013 || c === 0x2014) out += "-";
    else if (c === 0x2019 || c === 0x2018) out += "'";
    else if (c < 32 || c > 255) out += "?";
    else if (c > 126) out += "\\" + c.toString(8).padStart(3, "0");
    else out += ch;
  }
  return out;
}

export function renderPdf({ lines, rules = [], title }: { lines: PdfLine[]; rules?: PdfRule[]; title: string }): Uint8Array {
  const ops: string[] = [];
  for (const r of rules) ops.push(`${r.width ?? 0.5} w ${r.x1} ${r.y1} m ${r.x2} ${r.y2} l S`);
  for (const l of lines) {
    const [r, g, b] = l.color ?? [0.078, 0.125, 0.106];
    ops.push(`BT ${r} ${g} ${b} rg /${l.bold ? "F2" : "F1"} ${l.size ?? 10} Tf ${l.x} ${l.y} Td (${esc(l.text)}) Tj ET`);
  }
  const content = ops.join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    `<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`,
    `<< /Title (${esc(title)}) /Producer (Rota) >>`,
  ];
  let body = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(Buffer.byteLength(body, "latin1"));
    body += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(body, "latin1");
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 7 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(body, "latin1"));
}
