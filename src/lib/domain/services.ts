import { formatPence } from "./money";

export type QuestionOption = { value: string; label: string; price_bps?: number };
export type Question = {
  id: string; key: string; label: string; help: string | null; kind: "text" | "textarea" | "number" | "select" | "multiselect" | "boolean" | "photo";
  options: QuestionOption[]; required: boolean; min_value: number | null; max_value: number | null; price_role: string;
};
export type Frequency = { id: string; label: string; interval_days: number; price_bps: number };
export type AnswerValue = string | number | boolean | string[];
export type StoredAnswer = { key: string; label: string; value: AnswerValue; display: string };
export type QuoteOption = { operator_id: string | null; price_pence: number; name?: string; description?: string | null; years?: number | null; rating?: number | null; reviews?: number; checks?: string[] };
export type Quote = { source: "platform" | "partner"; partners: number; options: QuoteOption[] };

/** "Every 4 weeks" from a number of days. */
export function every(days: number): string {
  if (days === 7) return "Weekly";
  return days % 7 === 0 ? `Every ${days / 7} weeks` : `Every ${days} days`;
}

/** What a "from" price buys: "for 2 hours", "a month", "a visit". */
export function pricePer(p: { unit_label: string | null; included_units: number }, period: string | null, recurring = false): string {
  if (period === "month") return "a month";
  if (p.unit_label) return p.included_units > 1 ? `for ${p.included_units} ${p.unit_label}s` : `for 1 ${p.unit_label}`;
  return recurring ? "a visit" : "";
}

/** The exact wording a customer agrees to. Stored with the booking. */
export function approvalText(i: { service: string; partner: string | null; date: string; pricePence: number; frequency: string | null }): string {
  const price = formatPence(i.pricePence);
  return i.frequency
    ? `I approve ${i.service}${i.partner ? ` by ${i.partner}` : ""}, ${i.frequency.toLowerCase()} from ${i.date}, for ${price} a visit, charged after each completed visit until I cancel.`
    : `I approve ${i.service}${i.partner ? ` by ${i.partner}` : ""} on ${i.date} for ${price}.`;
}

/** Checks one answer the way the database will, so mistakes show next to the question. */
export function answerError(q: Question, v: AnswerValue | undefined): string | null {
  const blank = v === undefined || v === "" || (Array.isArray(v) && v.length === 0);
  if (blank) return q.required ? (q.kind === "photo" ? "Add at least one photo" : q.kind === "select" || q.kind === "boolean" ? "Choose one" : "This is needed for your booking") : null;
  if (q.kind === "number") {
    const n = Number(v);
    if (!Number.isInteger(n)) return "Enter a whole number";
    if (q.min_value !== null && n < q.min_value) return `The minimum is ${q.min_value}`;
    if (q.max_value !== null && n > q.max_value) return `The maximum is ${q.max_value}`;
  }
  return null;
}

export type Stage = "finding" | "action" | "confirmed" | "active" | "paused" | "past_due" | "completed" | "cancelled" | "unfilled";
/** One customer-facing state from the request and whatever it has become. */
export function bookingStage(b: { status: string; order?: string | null; plan?: string | null }): Stage {
  if (b.status === "unfilled") return "unfilled";
  if (b.status === "cancelled" || b.order === "cancelled" || b.plan === "cancelled") return "cancelled";
  if (b.status === "open" || b.status === "unmatched") return "finding";
  if (b.order === "awaiting_payment" || b.plan === "pending_mandate") return "action";
  if (b.order === "completed") return "completed";
  if (b.plan === "paused" || b.plan === "past_due" || b.plan === "active") return b.plan;
  return "confirmed";
}
export const STAGE_LABEL: Record<Stage, string> = {
  finding: "Waiting for a partner", action: "Needs payment set-up", confirmed: "Confirmed", active: "Active", paused: "Paused", past_due: "Payment issue",
  completed: "Completed", cancelled: "Cancelled", unfilled: "No partner found",
};
