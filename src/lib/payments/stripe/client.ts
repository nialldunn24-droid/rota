import "server-only";
import Stripe from "stripe";
import { env, requireIntegration } from "@/lib/env";

let client: Stripe | null = null;

export function stripe(): Stripe {
  requireIntegration("stripeConnect");
  if (!client) client = new Stripe(env().STRIPE_SECRET_KEY!, { appInfo: { name: "ROTA" }, maxNetworkRetries: 2 });
  return client;
}
