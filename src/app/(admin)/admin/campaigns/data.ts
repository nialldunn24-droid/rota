import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { must } from "@/lib/supabase/must";

export const EXCLUSION_LABELS: Record<string, string> = {
  no_marketing_consent: "No marketing consent", no_consent_record: "No consent record", unsubscribed: "Unsubscribed",
  no_address: "No email or mobile", payment_issue: "Failed payment", already_ordered: "Already ordered this",
  account_closed: "Account closed", whatsapp_not_opted_in: "Not opted in to WhatsApp",
};

/** Delivery and conversion figures per campaign, from the records the send pipeline writes. */
export async function campaignStats(db: SupabaseClient<Database>, ids: string[]) {
  if (!ids.length) return new Map<string, { audience: number; excluded: number; delivered: number; failed: number; clicked: number; messages: number; orders: number; revenue: number }>();
  const [aud, msgs, events, conv] = await Promise.all([
    must(db.from("campaign_audiences").select("campaign_id,excluded_reason").in("campaign_id", ids)),
    must(db.from("campaign_messages").select("campaign_id,clicked_at").in("campaign_id", ids)),
    must(db.from("notification_events").select("campaign_id,status").in("campaign_id", ids)),
    must(db.from("campaign_conversions").select("campaign_id,revenue_pence").in("campaign_id", ids)),
  ]);
  const out = new Map<string, { audience: number; excluded: number; delivered: number; failed: number; clicked: number; messages: number; orders: number; revenue: number }>();
  for (const id of ids) {
    const a = aud.filter((x) => x.campaign_id === id), m = msgs.filter((x) => x.campaign_id === id), e = events.filter((x) => x.campaign_id === id), c = conv.filter((x) => x.campaign_id === id);
    out.set(id, {
      audience: a.filter((x) => !x.excluded_reason).length, excluded: a.filter((x) => x.excluded_reason).length,
      delivered: e.filter((x) => x.status === "sent" || x.status === "delivered").length, failed: e.filter((x) => x.status === "failed").length,
      clicked: m.filter((x) => x.clicked_at).length, messages: m.length,
      orders: c.length, revenue: c.reduce((s, x) => s + Number(x.revenue_pence), 0),
    });
  }
  return out;
}
