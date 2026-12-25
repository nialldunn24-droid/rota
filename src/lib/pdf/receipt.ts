import { formatPence } from "@/lib/domain/money";
import { renderPdf, type PdfLine } from "./simple";

export type ReceiptInput = {
  reference: string; issuedOn: string; customerName: string; address: string[];
  description: string; amountPence: number; paidOn: string | null; method: string; status: string;
  refundedPence: number; supportEmail: string;
};

/** A payment receipt. Rota is not VAT-registered in this configuration, so no VAT lines are shown. */
export function receiptPdf(r: ReceiptInput): Uint8Array {
  const green: [number, number, number] = [0.055, 0.231, 0.18];
  const muted: [number, number, number] = [0.357, 0.42, 0.388];
  const lines: PdfLine[] = [
    { text: "Rota", x: 56, y: 780, size: 26, bold: true, color: green },
    { text: "Payment receipt", x: 56, y: 752, size: 12, color: muted },
    { text: `Reference  ${r.reference}`, x: 360, y: 784, size: 10 },
    { text: `Issued  ${r.issuedOn}`, x: 360, y: 768, size: 10 },
    { text: "Billed to", x: 56, y: 700, size: 9, bold: true, color: muted },
    { text: r.customerName, x: 56, y: 684, size: 11 },
    ...r.address.map((a, i) => ({ text: a, x: 56, y: 668 - i * 14, size: 10 })),
    { text: "Description", x: 56, y: 580, size: 9, bold: true, color: muted },
    { text: "Amount", x: 470, y: 580, size: 9, bold: true, color: muted },
    { text: r.description, x: 56, y: 556, size: 11 },
    { text: formatPence(r.amountPence), x: 470, y: 556, size: 11 },
  ];
  let y = 530;
  if (r.refundedPence > 0) {
    lines.push({ text: "Refunded", x: 56, y, size: 11 }, { text: `-${formatPence(r.refundedPence)}`, x: 470, y, size: 11 });
    y -= 26;
  }
  lines.push(
    { text: "Total", x: 56, y: y - 8, size: 12, bold: true },
    { text: formatPence(r.amountPence - r.refundedPence), x: 470, y: y - 8, size: 12, bold: true },
    { text: `Paid by ${r.method}${r.paidOn ? ` on ${r.paidOn}` : ""}. Status: ${r.status}.`, x: 56, y: y - 48, size: 10 },
    { text: `Questions about this payment? Email ${r.supportEmail}.`, x: 56, y: 80, size: 9, color: muted },
  );
  return renderPdf({ title: `Rota receipt ${r.reference}`, lines, rules: [{ x1: 56, y1: 570, x2: 539, y2: 570 }, { x1: 56, y1: y + 10, x2: 539, y2: y + 10 }] });
}
