import { createHmac, timingSafeEqual } from "node:crypto";

export interface GcEvent {
  id: string;
  created_at: string;
  resource_type: string;
  action: string;
  links: Record<string, string>;
  details?: { cause?: string; description?: string; origin?: string; reason_code?: string };
  metadata?: Record<string, string>;
}

export class InvalidWebhookSignature extends Error {
  constructor() { super("Invalid webhook signature"); }
}

/** HMAC-SHA256 of the raw body, compared in constant time (GoCardless spec). */
export function verifyGoCardlessSignature(rawBody: string, secret: string, signature: string | null): boolean {
  if (!signature || !secret) return false;
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signature, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function parseGoCardlessWebhook(rawBody: string, secret: string, signature: string | null): GcEvent[] {
  if (!verifyGoCardlessSignature(rawBody, secret, signature)) throw new InvalidWebhookSignature();
  const body = JSON.parse(rawBody) as { events?: GcEvent[] };
  if (!Array.isArray(body.events)) throw new Error("Malformed webhook body");
  return body.events;
}
