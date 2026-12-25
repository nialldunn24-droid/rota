import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { smsKeyword } from "@/lib/http/cron";
import { handleOnce } from "@/lib/services/webhook-events";
import { createAdminClient } from "@/lib/supabase/admin";
import { must } from "@/lib/supabase/must";
import { verifyTwilioSignature } from "@/lib/twilio/client";

export const dynamic = "force-dynamic";

const EMPTY_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response></Response>';
const twiml = (status = 200) => new NextResponse(EMPTY_TWIML, { status, headers: { "content-type": "text/xml" } });

/**
 * Twilio delivery status callbacks and inbound messages. The signature is
 * checked against the public URL Twilio was configured with (the app URL),
 * not the internal request URL, which differs behind Vercel's proxy.
 * Inbound STOP/START keep our consent records in line with Twilio's own
 * carrier-level opt-out.
 */
export async function POST(req: Request) {
  if (!env().TWILIO_AUTH_TOKEN) return NextResponse.json({ error: "Twilio is not configured" }, { status: 503 });
  const form = await req.formData();
  const params = Object.fromEntries([...form.entries()].map(([k, v]) => [k, String(v)]));
  const url = `${env().NEXT_PUBLIC_APP_URL}/api/webhooks/twilio${new URL(req.url).search}`;
  if (!verifyTwilioSignature(req.headers.get("x-twilio-signature"), url, params)) return twiml(403);

  const db = createAdminClient();
  const sid = params.MessageSid ?? params.SmsSid;
  if (!sid) return twiml(400);
  const status = params.MessageStatus ?? params.SmsStatus ?? "";

  if (status === "received" || (!params.MessageStatus && params.Body !== undefined)) {
    const keyword = smsKeyword(params.Body);
    const r = await handleOnce(db, "twilio", { id: `in:${sid}`, type: `inbound.${keyword ?? "message"}`, resourceId: sid, payload: { from: params.From, keyword } }, async () => {
      if (!keyword) return "ignored";
      const n = await must(db.rpc("apply_sms_keyword", { p_from: params.From ?? "", p_keyword: keyword }));
      return `${keyword}:${n}`;
    });
    return twiml(r.status === "failed" ? 500 : 200);
  }

  const r = await handleOnce(db, "twilio", { id: `${sid}:${status}`, type: `status.${status}`, resourceId: sid, payload: { status, error: params.ErrorCode ?? null } }, async () => {
    const log = await must(db.from("notification_delivery_logs").select("notification_event_id").eq("provider", "twilio").eq("provider_message_id", sid).limit(1).maybeSingle());
    if (!log) return "unknown_message";
    await must(db.from("notification_delivery_logs").insert({ notification_event_id: log.notification_event_id, provider: "twilio", provider_message_id: sid, status, error: params.ErrorCode ? `Twilio ${params.ErrorCode}` : null }));
    if (status === "delivered") await must(db.from("notification_events").update({ status: "delivered" }).eq("id", log.notification_event_id));
    if (status === "failed" || status === "undelivered") await must(db.from("notification_events").update({ status: "failed" }).eq("id", log.notification_event_id).neq("status", "delivered"));
    return status;
  });
  return twiml(r.status === "failed" ? 500 : 200);
}
