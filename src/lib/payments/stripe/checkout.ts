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
}): Promise<{ url: string; sessionId: string }> {
  const appUrl = env().NEXT_PUBLIC_APP_URL;
  const session = await stripe().checkout.sessions.create({
    mode: "payment",
    currency: "gbp",
    ...(input.stripeCustomerId ? { customer: input.stripeCustomerId } : { customer_email: input.email ?? undefined, customer_creation: "always" }),
    line_items: [{ quantity: 1, price_data: { currency: "gbp", unit_amount: input.pricePence, product_data: { name: input.productName } } }],
    metadata: { service_order_id: input.orderId },
    payment_intent_data: { metadata: { service_order_id: input.orderId }, transfer_group: `order_${input.orderId}` },
    success_url: `${appUrl}/account/services?paid=${input.orderId}`,
    cancel_url: `${appUrl}/account/services?cancelled=${input.orderId}`,
  }, { idempotencyKey: `checkout-${input.orderId}` });
  return { url: session.url!, sessionId: session.id };
}
