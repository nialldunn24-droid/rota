import { env } from "@/lib/env";
import { handleStripeWebhook } from "@/lib/payments/stripe/webhook-route";

export const dynamic = "force-dynamic";

/** Connect events from operators' Express accounts: onboarding status, payouts, reversals. */
export async function POST(req: Request) {
  return handleStripeWebhook(req, env().STRIPE_CONNECT_WEBHOOK_SECRET, "stripe_connect");
}
