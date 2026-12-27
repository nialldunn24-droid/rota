import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { must } from "@/lib/supabase/must";

/**
 * Everything the customer portal reads goes through the user's own session,
 * so row-level security decides what is visible. Only signed photo URLs use
 * the service role, and only for photo rows RLS has already returned.
 */
export const getCustomerHome = cache(async (userId: string) => {
  const db = await createClient();
  const [profile, subs, settings, names] = await Promise.all([
    must(db.from("profiles").select("id,full_name,email,phone").eq("id", userId).single()),
    must(db.from("subscriptions").select("*, properties(id,address_line1,address_line2,town,postcode,service_area_id)")
      .is("request_id", null).neq("status", "cancelled").order("created_at", { ascending: true })),
    must(db.from("platform_settings").select("skip_cutoff_hours,max_skips_per_year,service_interval_days,support_email,support_phone").single()),
    must(db.rpc("my_cleaner_names")),
  ]);
  const cleaners = new Map((names as unknown as { operator_id: string; first_name: string }[]).map((n) => [n.operator_id, n.first_name]));
  return { profile, subscriptions: subs, settings, cleaners };
});

export async function getSubscriptionDetail(subscriptionId: string) {
  const db = await createClient();
  const now = new Date();
  const yearAgo = new Date(now.getTime() - 365 * 86400_000).toISOString();
  const [upcoming, recent, skips, access, payments] = await Promise.all([
    must(db.from("jobs").select("id,service_date,status,bin_count,operator_id,job_type").eq("subscription_id", subscriptionId)
      .in("status", ["scheduled", "in_progress"]).order("service_date").limit(3)),
    must(db.from("jobs").select("id,service_date,status,bin_count,operator_id,completed_at,failure_reason,completion_method, job_proof_photos(id,storage_path)")
      .eq("subscription_id", subscriptionId).in("status", ["completed", "skipped", "failed"]).order("service_date", { ascending: false }).limit(6)),
    must(db.from("subscription_skips").select("id,created_at").eq("subscription_id", subscriptionId).gte("created_at", yearAgo)),
    must(db.from("subscriptions").select("property_id").eq("id", subscriptionId).single())
      .then((s) => must(db.from("property_access_instructions").select("*").eq("property_id", s.property_id).maybeSingle())),
    must(db.from("payment_transactions").select("id,amount_pence,status,charge_date,created_at,description").eq("subscription_id", subscriptionId)
      .order("created_at", { ascending: false }).limit(3)),
  ]);
  return { upcoming, recent, skipsUsed: skips.length, access, payments };
}

/** Short-lived signed URLs for proof photos the caller is already allowed to see. */
export async function signPhotos(paths: string[], seconds = 600): Promise<Map<string, string>> {
  if (!paths.length) return new Map();
  const { data, error } = await createAdminClient().storage.from("job-proofs").createSignedUrls(paths, seconds);
  if (error || !data) return new Map();
  return new Map(data.flatMap((d) => (d.signedUrl && d.path ? [[d.path, d.signedUrl] as [string, string]] : [])));
}
