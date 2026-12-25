import "server-only";
import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { stripe } from "./client";
import { processStripeEvent } from "./process";
import { handleOnce, type WebhookProvider } from "@/lib/services/webhook-events";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Shared handler for the platform and Connect endpoints: each has its own
 * signing secret. Verification uses the raw body and Stripe's timestamped
 * signature (replay window enforced by the SDK).
 */
export async function handleStripeWebhook(req: Request, secret: string | undefined, provider: Extract<WebhookProvider, "stripe" | "stripe_connect">) {
  if (!secret) return NextResponse.json({ error: "Stripe webhooks are not configured" }, { status: 503 });
  const raw = await req.text();
  let ev: Stripe.Event;
  try {
    ev = stripe().webhooks.constructEvent(raw, req.headers.get("stripe-signature") ?? "", secret);
  } catch {
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }
  const db = createAdminClient();
  const obj = ev.data.object as { id?: string };
  const r = await handleOnce(db, provider, { id: ev.id, type: ev.type, resourceId: obj.id ?? null, payload: ev }, () => processStripeEvent(db, ev));
  if (r.status === "failed") {
    console.error("stripe webhook failure", ev.id, r.error);
    return NextResponse.json({ status: r.status }, { status: 500 });
  }
  return NextResponse.json({ status: r.status, result: r.result ?? null });
}
