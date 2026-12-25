import { describe, expect, it } from "vitest";
import { receiptPdf } from "@/lib/pdf/receipt";
import { renderPdf } from "@/lib/pdf/simple";

const latin1 = (b: Uint8Array) => Buffer.from(b).toString("latin1");

describe("pdf writer", () => {
  it("writes a cross-reference table whose offsets point at each object", () => {
    const s = latin1(renderPdf({ title: "t", lines: [{ text: "Hello (world) \\ £5", x: 10, y: 10 }] }));
    expect(s.startsWith("%PDF-1.4")).toBe(true);
    const startxref = Number(/startxref\n(\d+)/.exec(s)![1]);
    expect(s.slice(startxref, startxref + 4)).toBe("xref");
    const offsets = [...s.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    expect(offsets).toHaveLength(7);
    offsets.forEach((o, i) => expect(s.slice(o, o + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
    expect(s).toContain("(Hello \\(world\\) \\\\ \\2435) Tj"); // £ as WinAnsi octal 243
  });

  it("stream length matches the content bytes", () => {
    const s = latin1(renderPdf({ title: "t", lines: [{ text: "abc", x: 1, y: 2, bold: true }] }));
    const m = /<< \/Length (\d+) >>\nstream\n([\s\S]*?)\nendstream/.exec(s)!;
    expect(Number(m[1])).toBe(Buffer.byteLength(m[2]!, "latin1"));
  });

  it("receipt nets refunds from the total", () => {
    const s = latin1(receiptPdf({ reference: "AB12CD34", issuedOn: "1 Jan 2027", customerName: "Sarah", address: ["14 Claypath", "DH1 4EL"],
      description: "Gutter clearing", amountPence: 9500, paidOn: "30 Dec 2026", method: "Direct Debit", status: "paid", refundedPence: 2000, supportEmail: "x@y.z" }));
    expect(s).toContain("(-\\24320.00)");
    expect(s).toContain("(\\24375.00)");
  });
});
