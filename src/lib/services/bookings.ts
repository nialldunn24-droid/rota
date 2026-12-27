import "server-only";
import { cache } from "react";
import { ukToday } from "@/lib/domain/dates";
import { bookingStage, type Stage, type StoredAnswer } from "@/lib/domain/services";
import { createAdminClient } from "@/lib/supabase/admin";
import { must } from "@/lib/supabase/must";
import { createClient } from "@/lib/supabase/server";

/** Customer reads for marketplace bookings. All through the customer's own session, so row-level security applies. */
export type Partner = { operator_id: string; business_name: string; legal_form: string | null; company_number: string | null; description: string | null; rating: number | null; reviews: number; checks: string[] };
type Prop = { id: string; label: string | null; address_line1: string; postcode: string; service_area_id: string | null };
type Order = { id: string; status: string; scheduled_date: string | null; payment_method: string | null };
type Plan = { id: string; status: string; visit_price_pence: number | null; service_interval_days: number; frequency_id: string | null; paused_until: string | null };
export type Booking = {
  id: string; reference: string; kind: "one_off" | "recurring"; status: string; requested_date: string; price_pence: number; created_at: string; interval_days: number | null;
  operator_id: string | null; chosen_operator_id: string | null; pay_by: string | null; payment_method: string; photo_paths: string[];
  partner_snapshot: { business_name?: string; legal_form?: string; company_number?: string | null } | null; answers: StoredAnswer[];
  service: { id: string; name: string; slug: string; image_url: string | null; cancel_cutoff_hours: number | null }; property: Prop; order: Order | null; plan: Plan | null; stage: Stage;
};

const SELECT = "*, service_products(id,name,slug,image_url,cancel_cutoff_hours), properties(id,label,address_line1,postcode,service_area_id), service_orders(id,status,scheduled_date,payment_method), subscriptions(id,status,visit_price_pence,service_interval_days,frequency_id,paused_until)";
const first = <T,>(v: unknown): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null) as T | null;

function shape(r: Record<string, unknown>): Booking {
  const order = first<Order>(r.service_orders), plan = first<Plan>(r.subscriptions);
  return { ...(r as unknown as Booking), price_pence: Number(r.price_pence), answers: (r.answers ?? []) as StoredAnswer[], service: r.service_products as Booking["service"], property: r.properties as Prop, order, plan,
    stage: bookingStage({ status: String(r.status), order: order?.status, plan: plan?.status }) };
}

export const getBookings = cache(async (userId: string): Promise<Booking[]> => {
  const db = await createClient();
  const rows = await must(db.from("booking_requests").select(SELECT).eq("customer_id", userId).order("created_at", { ascending: false }).limit(200));
  return (rows as unknown as Record<string, unknown>[]).map(shape);
});

export const getPartners = cache(async (): Promise<Map<string, Partner>> => {
  const rows = await must((await createClient()).rpc("my_booking_partners")) as unknown as Partner[];
  return new Map(rows.map((r) => [r.operator_id, r]));
});

export type Visit = {
  id: string; service_date: string; status: string; job_type: string; bin_count: number; operator_id: string | null; request_id: string | null; subscription_id: string | null; service_order_id: string | null;
  completed_at: string | null; failure_reason: string | null; gross_value_pence: number; service: string; address: string; photo?: string | null;
};
const VISIT = "id,service_date,status,job_type,bin_count,operator_id,request_id,subscription_id,service_order_id,completed_at,failure_reason,gross_value_pence, service_products(name), properties(address_line1), job_proof_photos(storage_path)";
type VisitRow = Omit<Visit, "service" | "address"> & { service_products: { name: string } | null; properties: { address_line1: string } | null; job_proof_photos: { storage_path: string }[] };
const visit = (r: unknown): Visit & { paths: string[] } => { const v = r as VisitRow; return { ...v, service: v.service_products?.name ?? "Visit", address: v.properties?.address_line1 ?? "", paths: v.job_proof_photos.map((p) => p.storage_path) }; };

export async function getUpcomingVisits(userId: string, limit = 60) {
  const db = await createClient();
  return (await must(db.from("jobs").select(VISIT).eq("customer_id", userId).in("status", ["scheduled", "in_progress"]).gte("service_date", ukToday()).order("service_date").limit(limit))).map(visit);
}
export async function getPastVisits(userId: string, limit = 60) {
  const db = await createClient();
  return (await must(db.from("jobs").select(VISIT).eq("customer_id", userId).in("status", ["completed", "failed", "skipped"]).order("service_date", { ascending: false }).limit(limit))).map(visit);
}

export async function getBooking(userId: string, id: string) {
  const db = await createClient();
  const row = await must(db.from("booking_requests").select(SELECT).eq("customer_id", userId).eq("id", id).maybeSingle());
  if (!row) return null;
  const b = shape(row as unknown as Record<string, unknown>);
  const [visits, messages, tickets, reviews, frequencies, mandates, partners] = await Promise.all([
    must(db.from("jobs").select(VISIT).eq("request_id", id).neq("status", "cancelled").order("service_date")).then((r) => r.map(visit)),
    must(db.from("booking_messages").select("id,sender_role,body,created_at").eq("request_id", id).order("created_at").limit(100)),
    must(db.from("support_tickets").select("id,reference,kind,status").eq("request_id", id).eq("opened_by", userId).order("created_at", { ascending: false })),
    must(db.from("reviews").select("job_id,rating").eq("customer_id", userId)),
    b.kind === "recurring" ? must(db.from("service_frequencies").select("id,label,interval_days").eq("product_id", b.service.id).eq("active", true).order("sort_order")) : Promise.resolve([]),
    must(db.from("customer_mandates").select("id").eq("customer_id", userId).eq("status", "active").limit(1)),
    getPartners(),
  ]);
  const photos = b.photo_paths.length ? (await createAdminClient().storage.from("booking-photos").createSignedUrls(b.photo_paths, 600)).data ?? [] : [];
  return { ...b, visits, messages, tickets, reviewed: new Map(reviews.map((r) => [r.job_id, r.rating])), frequencies, hasMandate: mandates.length > 0,
    partner: partners.get(b.operator_id ?? b.chosen_operator_id ?? "") ?? null, photoUrls: photos.flatMap((p) => (p.signedUrl ? [p.signedUrl] : [])) };
}

export type PlanCard = {
  id: string; href: string; name: string; image: string | null; status: string; provider: string | null; address: string; frequency: string; next: string | null; priceLabel: { pence: number; per: string }; pausedUntil: string | null; kind: "round" | "partner"; productId: string;
};
/** Every live subscription, whichever way it is delivered. */
export async function getPlans(userId: string): Promise<PlanCard[]> {
  const db = await createClient();
  const [subs, visits, partners] = await Promise.all([
    must(db.from("subscriptions").select("id,product_id,status,request_id,operator_id,monthly_price_pence,visit_price_pence,billing_mode,service_interval_days,paused_until, service_products(name,image_url), service_frequencies(label), properties(address_line1,label), booking_requests(chosen_operator_id)")
      .eq("customer_id", userId).neq("status", "cancelled").order("created_at")),
    getUpcomingVisits(userId, 200), getPartners(),
  ]);
  const { every } = await import("@/lib/domain/services");
  type Row = { service_products: { name: string; image_url: string | null }; service_frequencies: { label: string } | null; properties: { address_line1: string; label: string | null }; booking_requests: { chosen_operator_id: string | null } | null };
  return subs.map((s) => {
    const r = s as unknown as Row, next = visits.find((v) => v.subscription_id === s.id);
    const op = next?.operator_id ?? s.operator_id ?? r.booking_requests?.chosen_operator_id ?? "";
    return { id: s.id, productId: s.product_id, kind: s.request_id ? "partner" : "round", href: s.request_id ? `/account/bookings/${s.request_id}` : `/account/subscription?sub=${s.id}`, name: r.service_products.name, image: r.service_products.image_url,
      status: s.status, provider: partners.get(op)?.business_name ?? null, address: r.properties.label || r.properties.address_line1, frequency: r.service_frequencies?.label ?? every(s.service_interval_days), next: next?.service_date ?? null,
      priceLabel: s.billing_mode === "per_visit" ? { pence: Number(s.visit_price_pence), per: "a visit" } : { pence: Number(s.monthly_price_pence), per: "a month" }, pausedUntil: s.paused_until };
  });
}
