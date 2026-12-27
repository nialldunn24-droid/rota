import "server-only";
import { cache } from "react";
import { addDays, ukToday } from "@/lib/domain/dates";
import type { StoredAnswer } from "@/lib/domain/services";
import { getCatalogue } from "@/lib/services/catalogue";
import { createAdminClient } from "@/lib/supabase/admin";
import { must } from "@/lib/supabase/must";
import { createClient } from "@/lib/supabase/server";

/** Partner reads. Always through the partner's own session or functions that filter by auth.uid(). */
export const PARTNER_TERMS_VERSION = "2026-12";

export type PartnerCheck = { key: string; label: string; description: string | null; expires: boolean; status: "missing" | "pending" | "verified" | "rejected" | "expired"; expiresOn: string | null; note: string | null; for: string[] };

export const getPartnerSetup = cache(async (userId: string) => {
  const db = await createClient();
  const op = await must(db.from("operator_profiles").select("*").eq("user_id", userId).maybeSingle());
  const catalogue = await getCatalogue();
  if (!op) return { op: null, catalogue, services: [], areas: [] as string[], checks: [] as PartnerCheck[], gaps: ["business"], commission: new Map<string, number>() };
  const [services, areas, checks, requirements, gaps, commission, byCategory, byProduct] = await Promise.all([
    must(db.from("partner_services").select("*").eq("operator_id", userId)), must(db.from("partner_areas").select("code").eq("operator_id", userId).order("code")),
    must(db.from("partner_checks").select("*").eq("operator_id", userId)), must(db.from("verification_requirements").select("*").order("sort_order")),
    must(db.rpc("partner_application_gaps", { p_operator: userId })) as Promise<unknown> as Promise<string[]>, must(db.rpc("my_commissions")),
    must(db.from("category_requirements").select("category_id,requirement_key")), must(db.from("product_requirements").select("product_id,requirement_key")),
  ]);
  const chosen = catalogue.flatMap((c) => c.services.filter((s) => services.some((x) => x.product_id === s.id)).map((s) => ({ ...s, categoryId: c.id })));
  const today = ukToday();
  const list = requirements.flatMap((r): PartnerCheck[] => {
    const need = r.applies_to_all ? chosen : chosen.filter((s) => byProduct.some((x) => x.product_id === s.id && x.requirement_key === r.key) || byCategory.some((x) => x.category_id === s.categoryId && x.requirement_key === r.key));
    const c = checks.find((x) => x.requirement_key === r.key);
    if (!r.applies_to_all && !need.length && !c) return [];
    const status = !c ? "missing" : c.status === "verified" && c.expires_on && c.expires_on < today ? "expired" : c.status as PartnerCheck["status"];
    return [{ key: r.key, label: r.label, description: r.description, expires: r.expires, status, expiresOn: c?.expires_on ?? null, note: c?.note ?? null, for: r.applies_to_all ? [] : need.map((s) => s.name) }];
  });
  return { op, catalogue, services, areas: areas.map((a) => a.code), checks: list, gaps, commission: new Map((commission as unknown as { product_id: string; commission_bps: number }[]).map((c) => [c.product_id, c.commission_bps])) };
});
export type PartnerSetup = Awaited<ReturnType<typeof getPartnerSetup>>;

export type PartnerRequest = {
  request_id: string; offer_id: string; stage: "new" | "awaiting_customer" | "confirmed" | "completed" | "cancelled" | "closed"; reference: string; product_id: string; service: string; kind: "one_off" | "recurring";
  interval_days: number | null; requested_date: string; district: string; town: string | null; price_pence: number; commission_bps: number; earning_pence: number; answers: StoredAnswer[]; photo_paths: string[];
  expires_at: string; offered_at: string; subscription_id: string | null; next_date: string | null;
};
/** Requests offered to or held by this partner. Carries the district and town only, never the address. */
export const getPartnerRequests = cache(async (): Promise<PartnerRequest[]> => {
  const rows = await must((await createClient()).rpc("partner_requests")) as unknown as PartnerRequest[];
  return rows.map((r) => ({ ...r, price_pence: Number(r.price_pence), earning_pence: Number(r.earning_pence) })).sort((a, b) => b.offered_at.localeCompare(a.offered_at));
});

/** Photos the customer added. Signed only for paths on a request this partner has been shown. */
export async function requestPhotos(r: PartnerRequest): Promise<string[]> {
  if (!r.photo_paths.length || !["new", "awaiting_customer", "confirmed"].includes(r.stage)) return [];
  const { data } = await createAdminClient().storage.from("booking-photos").createSignedUrls(r.photo_paths, 600);
  return (data ?? []).flatMap((d) => (d.signedUrl ? [d.signedUrl] : []));
}

export type PartnerJob = { job_id: string; request_id: string | null; service_date: string; status: string; service: string; district: string; town: string | null; gross_pence: number; commission_bps: number; earning_pence: number; recurring: boolean; requires_photo: boolean; name?: string };
export const getPartnerJobs = cache(async (from: string, to: string): Promise<PartnerJob[]> => {
  const db = await createClient();
  const rows = await must(db.rpc("partner_jobs", { p_from: from, p_to: to })) as unknown as PartnerJob[];
  const names = rows.length ? await must(db.rpc("partner_customer_names", { p_jobs: rows.map((r) => r.job_id) })) as unknown as { job_id: string; first_name: string }[] : [];
  const by = new Map(names.map((n) => [n.job_id, n.first_name]));
  return rows.map((r) => ({ ...r, gross_pence: Number(r.gross_pence), earning_pence: Number(r.earning_pence), name: by.get(r.job_id) })).sort((a, b) => a.service_date.localeCompare(b.service_date));
});

export async function getPartnerPerformance(userId: string) {
  const db = await createClient(), today = ukToday(), from = addDays(today, -90);
  const [jobs, reviews, offers] = await Promise.all([
    must(db.from("jobs").select("status").eq("operator_id", userId).gte("service_date", from).lte("service_date", today).in("status", ["completed", "failed"])),
    must(db.from("reviews").select("rating").eq("operator_id", userId).eq("status", "published")),
    must(db.from("booking_offers").select("status").eq("operator_id", userId).gte("offered_at", `${from}T00:00:00Z`)),
  ]);
  const done = jobs.filter((j) => j.status === "completed").length, answered = offers.filter((o) => ["accepted", "declined", "expired"].includes(o.status));
  return { done, completion: jobs.length ? Math.round((done / jobs.length) * 100) : null, rating: reviews.length ? Math.round((reviews.reduce((s, r) => s + r.rating, 0) / reviews.length) * 10) / 10 : null, reviews: reviews.length,
    acceptance: answered.length ? Math.round((answered.filter((o) => o.status === "accepted").length / answered.length) * 100) : null };
}
