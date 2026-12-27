import "server-only";
import { cache } from "react";
import type { Frequency, Question, Quote, AnswerValue } from "@/lib/domain/services";
import { lookupPostcode } from "@/lib/postcode/postcodes-io";
import { createAdminClient } from "@/lib/supabase/admin";
import { must } from "@/lib/supabase/must";

/** The public catalogue. Only marketing-safe columns are read, with the service role, so pages can be cached. */
const PRODUCT = "id,slug,name,short_description,description,image_url,booking_type,fulfilment,pricing_source,unit_label,included_units,includes,excludes,featured,requires_photo,cancel_cutoff_hours";

export type CatalogueService = {
  id: string; slug: string; name: string; short_description: string | null; description: string | null; image_url: string | null; booking_type: string;
  fulfilment: string; pricing_source: string; unit_label: string | null; included_units: number; includes: string[]; excludes: string[]; featured: boolean;
  requires_photo: boolean; cancel_cutoff_hours: number | null;
};
export type CatalogueCategory = { id: string; slug: string; name: string; description: string | null; icon: string; services: CatalogueService[] };

export const getCatalogue = cache(async (): Promise<CatalogueCategory[]> => {
  const db = createAdminClient();
  const [cats, products] = await Promise.all([
    must(db.from("service_categories").select("id,slug,name,description,icon").eq("active", true).order("sort_order")),
    must(db.from("service_products").select(`${PRODUCT},category_id`).eq("active", true).order("sort_order")),
  ]);
  return cats.map((c) => ({ ...c, services: products.filter((p) => p.category_id === c.id) as unknown as CatalogueService[] })).filter((c) => c.services.length);
});

export type ServiceDetail = CatalogueService & { category: { name: string; slug: string }; frequencies: Frequency[]; questions: Question[]; checks: string[] };

export const getService = cache(async (slug: string): Promise<ServiceDetail | null> => {
  if (!/^[a-z0-9-]{2,80}$/.test(slug)) return null;
  const db = createAdminClient();
  const p = await must(db.from("service_products").select(`${PRODUCT}, service_categories!inner(name,slug,active)`).eq("slug", slug).eq("active", true).eq("service_categories.active", true).maybeSingle());
  if (!p) return null;
  const { service_categories: category, ...rest } = p as unknown as CatalogueService & { service_categories: { name: string; slug: string } };
  const [frequencies, questions, keys, reqs] = await Promise.all([
    must(db.from("service_frequencies").select("id,label,interval_days,price_bps").eq("product_id", rest.id).eq("active", true).order("sort_order")),
    must(db.from("service_questions").select("id,key,label,help,kind,options,required,min_value,max_value,price_role").eq("product_id", rest.id).eq("active", true).order("sort_order")),
    must(db.rpc("required_checks", { p_product: rest.id })),
    must(db.from("verification_requirements").select("key,label").order("sort_order")),
  ]);
  const required = new Set((keys as unknown as (string | { required_checks: string })[]).map((k) => (typeof k === "string" ? k : k.required_checks)));
  return { ...rest, category, frequencies, questions: questions as unknown as Question[], checks: reqs.filter((r) => required.has(r.key)).map((r) => r.label) };
});

export type Availability = { mode: "route" | "partner"; partners: number; fromPence: number; period: string };
export type PostcodeResult =
  | { ok: false; reason: "invalid" | "not_found" }
  | { ok: true; postcode: string; district: string; lat: number | null; lng: number | null; services: Map<string, Availability> };

/** What can really be booked at a postcode right now. Services with no approved, active partner are left out. */
export const servicesAt = cache(async (input: string): Promise<PostcodeResult> => {
  const place = await locate(input);
  if (!place.ok) return place;
  const rows = await must(createAdminClient().rpc("services_for_postcode", { p_postcode: place.postcode, p_lat: place.lat ?? undefined, p_lng: place.lng ?? undefined })) as unknown as
    { product_id: string; mode: "route" | "partner" | null; partners: number; from_price_pence: number | null; price_period: string }[];
  return { ...place, services: new Map(rows.filter((r) => r.mode && r.from_price_pence !== null).map((r) => [r.product_id, { mode: r.mode!, partners: r.partners, fromPence: Number(r.from_price_pence), period: r.price_period }])) };
});

/** Validates a postcode. If the lookup service is down, a well-formed postcode still works for area-based coverage. */
export async function locate(input: string) {
  const { normalisePostcode, postcodeDistrict } = await import("@/lib/domain/postcode");
  const pc = normalisePostcode(input);
  if (!pc) return { ok: false as const, reason: "invalid" as const };
  const r = await lookupPostcode(pc);
  if (!r.ok && r.reason === "not_found") return { ok: false as const, reason: "not_found" as const };
  return { ok: true as const, postcode: pc, district: postcodeDistrict(pc)!, lat: r.ok ? r.info.lat : null, lng: r.ok ? r.info.lng : null };
}

export async function recordDemand(postcode: string, slug: string | null, covered: boolean) {
  const { error } = await createAdminClient().rpc("record_demand", { p_postcode: postcode, p_product_slug: slug as string, p_covered: covered });
  if (error) console.error("record_demand failed", error.message);
}

export async function quote(i: { productId: string; postcode: string; lat: number | null; lng: number | null; answers: Record<string, AnswerValue>; frequencyId: string | null; date: string | null }): Promise<Quote> {
  return await must(createAdminClient().rpc("quote_service", { p_product: i.productId, p_postcode: i.postcode, p_lat: i.lat as number, p_lng: i.lng as number,
    p_answers: i.answers as never, p_frequency: i.frequencyId ?? undefined, p_date: i.date ?? undefined })) as unknown as Quote;
}

export async function serviceDates(i: { productId: string; postcode: string; lat: number | null; lng: number | null; recurring: boolean; operatorId?: string | null }): Promise<string[]> {
  const rows = await must(createAdminClient().rpc("service_dates", { p_product: i.productId, p_postcode: i.postcode, p_lat: i.lat as number, p_lng: i.lng as number, p_recurring: i.recurring, p_operator: i.operatorId ?? undefined }));
  return (rows as unknown as { service_date: string }[]).map((r) => r.service_date);
}

export const getRegions = cache(async () => must(createAdminClient().from("regions").select("name,slug,districts,status").order("sort_order")));

export type PublicReview = { rating: number; comment: string; first_name: string; service: string; partner: string; created_at: string };
export const getReviews = cache(async (productId?: string, limit = 6) =>
  await must(createAdminClient().rpc("public_reviews", { p_product: productId, p_limit: limit })) as unknown as PublicReview[]);

/** Districts with at least one approved partner taking work. Drawn only from partner and round coverage, never a fixed list. */
export const getCoveredDistricts = cache(async (): Promise<Set<string>> => {
  const db = createAdminClient();
  const [report, rounds] = await Promise.all([must(db.rpc("geography_report", { p_days: 1 })), must(db.from("service_areas").select("district").eq("status", "active"))]);
  return new Set([...(report as unknown as { district: string; partners: number }[]).filter((r) => Number(r.partners) > 0).map((r) => r.district), ...rounds.map((r) => r.district)]);
});
