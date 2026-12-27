import "server-only";
import { stripe } from "./client";
import { env } from "@/lib/env";

/**
 * Stripe Checkout for a one-off service the customer has already explicitly
 * approved. The order is only scheduled when the verified
 * checkout.session.completed webhook confirms payment.
 */
export async function createOneOffCheckout(input: {
  orderId: string; productName: string; pricePence: number; email: string | null; stripeCustomerId: string | null;
  /** Marketplace bookings: page to return to, the previous session, and when the held slot lapses. */
  returnPath?: string; previousSessionId?: string | null; payBy?: string | null;
}): Promise<{ url: string; sessionId: string }> {
  const appUrl = env().NEXT_PUBLIC_APP_URL;
  if (input.previousSessionId) {
    // Reopen a page the customer left rather than creating a second way to pay.
    const prev = await stripe().checkout.sessions.retrieve(input.previousSessionId);
    if (prev.status === "open" && prev.url) return { url: prev.url, sessionId: prev.id };
  }
  const ret = input.returnPath;
  // Stripe accepts 30 minutes to 24 hours. Payment after the slot has lapsed is refunded automatically.
  const lapse = input.payBy ? Math.floor(Date.parse(input.payBy) / 1000) : null, now = Math.floor(Date.now() / 1000);
  const expiresAt = lapse ? Math.min(Math.max(lapse, now + 31 * 60), now + 23 * 3600) : undefined;
  const session = await stripe().checkout.sessions.create({
    mode: "payment",
    currency: "gbp",
    ...(input.stripeCustomerId ? { customer: input.stripeCustomerId } : { customer_email: input.email ?? undefined, customer_creation: "always" }),
    line_items: [{ quantity: 1, price_data: { currency: "gbp", unit_amount: input.pricePence, product_data: { name: input.productName } } }],
    metadata: { service_order_id: input.orderId },
    payment_intent_data: { metadata: { service_order_id: input.orderId }, transfer_group: `order_${input.orderId}` },
    success_url: ret ? `${appUrl}${ret}?paid=1` : `${appUrl}/account/services?paid=${input.orderId}`,
    cancel_url: ret ? `${appUrl}${ret}` : `${appUrl}/account/services?cancelled=${input.orderId}`,
    ...(expiresAt ? { expires_at: expiresAt } : {}),
  }, { idempotencyKey: `checkout-${input.orderId}${input.previousSessionId ? `-${input.previousSessionId}` : ""}` });
  return { url: session.url!, sessionId: session.id };
}
