import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { InvalidWebhookSignature, parseGoCardlessWebhook, verifyGoCardlessSignature } from "@/lib/payments/gocardless/webhook";
import { billingDayFor } from "@/lib/payments/gocardless/process";

const secret = "whsec_test";
const body = JSON.stringify({ events: [{ id: "EV1", resource_type: "payments", action: "confirmed", links: { payment: "PM1" }, created_at: "2026-01-01T00:00:00Z" }] });
const sig = createHmac("sha256", secret).update(body).digest("hex");

describe("GoCardless webhook verification", () => {
  it("accepts a correctly signed body", () => {
    expect(verifyGoCardlessSignature(body, secret, sig)).toBe(true);
    expect(parseGoCardlessWebhook(body, secret, sig)).toHaveLength(1);
  });
  it("rejects a tampered body, wrong secret, or missing header", () => {
    expect(verifyGoCardlessSignature(body.replace("PM1", "PM2"), secret, sig)).toBe(false);
    expect(verifyGoCardlessSignature(body, "other", sig)).toBe(false);
    expect(verifyGoCardlessSignature(body, secret, null)).toBe(false);
    expect(verifyGoCardlessSignature(body, secret, "short")).toBe(false);
    expect(() => parseGoCardlessWebhook(body, secret, "deadbeef")).toThrow(InvalidWebhookSignature);
  });
});

describe("billing day", () => {
  it("bills a few days after the first clean, never after the 28th", () => {
    expect(billingDayFor("2026-09-04")).toBe(8);
    expect(billingDayFor("2026-09-26")).toBe(28);
    expect(billingDayFor("2026-09-28")).toBe(2);
  });
});
