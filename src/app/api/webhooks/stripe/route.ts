import { env } from "@/lib/env";
import { handleStripeWebhook } from "@/lib/payments/stripe/webhook-route";

export const dynamic = "force-dynamic";

/** Platform events: Checkout one-offs, refunds, disputes. */
export async function POST(req: Request) {
  return handleStripeWebhook(req, env().STRIPE_WEBHOOK_SECRET, "stripe");
}
