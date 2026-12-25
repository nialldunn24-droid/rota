import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Enums, Json } from "@/types/database";
import { decideDelivery, type Preferences } from "@/lib/domain/consent";

type Db = SupabaseClient<Database>;

export interface AudienceFilters {
  subscriptionStatuses: Enums<"subscription_status">[];   // e.g. ["active"]
  districts: string[];                                     // e.g. ["DH1", "DH7"]; empty = all
  routeTemplateIds: string[];                              // empty = all
  excludeIfOrderedProductId?: string | null;               // service-type filter
  maxBins?: number | null;                                 // e.g. 1 for "add a second bin"
}

export interface AudienceMember { profileId: string; propertyId: string; eligible: boolean; reason: string | null }

/** Builds a campaign audience from live data, applying consent and exclusion rules. */
export async function buildAudience(db: Db, filters: AudienceFilters, channel: Enums<"notification_channel">): Promise<AudienceMember[]> {
  let q = db.from("subscriptions")
    .select("customer_id, property_id, bin_count, status, consecutive_payment_failures, properties!inner(service_area_id, postcode, service_areas(district, route_template_id))")
    .in("status", filters.subscriptionStatuses.length ? filters.subscriptionStatuses : ["active"]);
  if (filters.maxBins) q = q.lte("bin_count", filters.maxBins);
  const { data: subs, error } = await q;
  if (error) throw new Error(error.message);
  type Row = { customer_id: string; property_id: string; consecutive_payment_failures: number; status: string;
    properties: { postcode: string; service_areas: { district: string; route_template_id: string | null } | null } };
  let rows = (subs ?? []) as unknown as Row[];
  if (filters.districts.length) rows = rows.filter((r) => filters.districts.includes(r.properties.service_areas?.district ?? ""));
  if (filters.routeTemplateIds.length) rows = rows.filter((r) => filters.routeTemplateIds.includes(r.properties.service_areas?.route_template_id ?? ""));
  const ids = [...new Set(rows.map((r) => r.customer_id))];
  if (!ids.length) return [];
  const [{ data: prefs }, { data: profiles }, ordered] = await Promise.all([
    db.from("notification_preferences").select("*").in("profile_id", ids),
    db.from("profiles").select("id,email,phone,deleted_at").in("id", ids),
    filters.excludeIfOrderedProductId
      ? db.from("service_orders").select("customer_id").eq("product_id", filters.excludeIfOrderedProductId).neq("status", "cancelled").in("customer_id", ids)
      : Promise.resolve({ data: [] as { customer_id: string }[] }),
  ]);
  const prefBy = new Map((prefs ?? []).map((p) => [p.profile_id, p]));
  const profBy = new Map((profiles ?? []).map((p) => [p.id, p]));
  const orderedSet = new Set((ordered.data ?? []).map((o) => o.customer_id));
  const seen = new Set<string>();
  const out: AudienceMember[] = [];
  for (const r of rows) {
    if (seen.has(r.customer_id)) continue;
    seen.add(r.customer_id);
    const prof = profBy.get(r.customer_id);
    const address = channel === "email" ? prof?.email : prof?.phone;
    let reason: string | null = null;
    if (!prof || prof.deleted_at) reason = "account_closed";
    else if (r.status === "past_due" || r.consecutive_payment_failures > 0) reason = "payment_issue";
    else if (orderedSet.has(r.customer_id)) reason = "already_ordered";
    else {
      const d = decideDelivery("marketing", channel, (prefBy.get(r.customer_id) ?? null) as Preferences | null, Boolean(address));
      if (!d.send) reason = d.reason;
    }
    out.push({ profileId: r.customer_id, propertyId: r.property_id, eligible: reason === null, reason });
  }
  return out;
}

/**
 * Freezes the audience and queues one marketing message per eligible
 * recipient. The draft -> sending transition is claimed atomically first, so
 * two admins pressing Launch at once cannot send twice. Offers carry a
 * per-recipient link (/c/<message id>) that records the click and opens the
 * one-tap approval in the customer portal. Opens are deliberately not tracked:
 * tracking pixels need consent under PECR.
 */
export async function launchCampaign(db: Db, campaignId: string, actorId: string, appUrl?: string): Promise<{ queued: number; excluded: number }> {
  const { data: c, error } = await db.from("campaigns").select("*").eq("id", campaignId).single();
  if (error) throw new Error(error.message);
  if (c.status !== "draft") throw new Error(`Campaign is already ${c.status}`);
  const future = c.scheduled_at && new Date(c.scheduled_at) > new Date();
  const runAt = future ? c.scheduled_at! : new Date().toISOString();
  const { data: claimed, error: claimErr } = await db.from("campaigns")
    .update({ status: future ? "scheduled" : "sending", sent_at: runAt })
    .eq("id", c.id).eq("status", "draft").select("id");
  if (claimErr) throw new Error(claimErr.message);
  if (!claimed?.length) throw new Error("Campaign is already launching");
  const audience = await buildAudience(db, c.filters as unknown as AudienceFilters, c.channel);
  let queued = 0;
  for (const m of audience) {
    const { data: aud } = await db.from("campaign_audiences").upsert(
      { campaign_id: c.id, profile_id: m.profileId, property_id: m.propertyId, excluded_reason: m.reason },
      { onConflict: "campaign_id,profile_id" }).select("id").single();
    if (!m.eligible || !aud) continue;
    const { data: msg } = await db.from("campaign_messages").upsert({ campaign_id: c.id, audience_id: aud.id }, { onConflict: "audience_id" }).select("id").single();
    const link = appUrl && msg && c.offer_product_id ? `${appUrl}/c/${msg.id}` : null;
    const body = link ? (c.channel === "email" ? `${c.body}\n\nSee the offer and approve it in one tap: ${link}` : `${c.body} ${link}`) : c.body;
    await db.rpc("enqueue_task", {
      p_type: "send_notification",
      p_payload: { template: "campaign", profile_id: m.profileId, category: "marketing", campaign_id: c.id, channels: [c.channel],
        vars: { subject: c.subject ?? c.name, body } } as Json,
      p_dedupe: `campaign:${c.id}:${m.profileId}`, p_run_at: runAt,
    });
    queued++;
  }
  await db.from("audit_logs").insert({ actor_id: actorId, action: "campaign.launch", entity_type: "campaign", entity_id: c.id, after: { queued, excluded: audience.length - queued } });
  return { queued, excluded: audience.length - queued };
}
