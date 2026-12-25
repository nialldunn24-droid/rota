import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { liveGoCardlessApi } from "@/lib/payments/gocardless/live-api";
import { processGoCardlessEvent } from "@/lib/payments/gocardless/process";
import { InvalidWebhookSignature, parseGoCardlessWebhook } from "@/lib/payments/gocardless/webhook";
import { handleOnce } from "@/lib/services/webhook-events";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/**
 * GoCardless webhooks. The raw body is verified (HMAC-SHA256, constant time)
 * before anything is parsed; each event is stored once and processed once.
 * 498 on a bad signature is GoCardless's documented convention. Any failed
 * event returns 500 so GoCardless retries the batch; already-processed events
 * in it are skipped as duplicates.
 */
export async function POST(req: Request) {
  const secret = env().GOCARDLESS_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: "GoCardless webhooks are not configured" }, { status: 503 });
  const raw = await req.text();
  let events;
  try {
    events = parseGoCardlessWebhook(raw, secret, req.headers.get("webhook-signature"));
  } catch (e) {
    if (e instanceof InvalidWebhookSignature) return NextResponse.json({ error: "Invalid signature" }, { status: 498 });
    return NextResponse.json({ error: "Malformed body" }, { status: 400 });
  }
  const db = createAdminClient();
  const results = [];
  for (const ev of events) {
    const r = await handleOnce(db, "gocardless", {
      id: ev.id, type: `${ev.resource_type}.${ev.action}`,
      resourceId: ev.links.payment ?? ev.links.mandate ?? ev.links.subscription ?? ev.links.billing_request ?? ev.links.refund ?? null, payload: ev,
    }, () => processGoCardlessEvent(db, liveGoCardlessApi, ev));
    results.push({ id: ev.id, ...r });
  }
  const failed = results.filter((r) => r.status === "failed");
  if (failed.length) console.error("gocardless webhook failures", failed.map((f) => ({ id: f.id, error: f.error })));
  return NextResponse.json({ results: results.map(({ id, status }) => ({ id, status })) }, { status: failed.length ? 500 : 200 });
}
