import "server-only";
import { cache } from "react";
import { addDays, isoWeekday, ukToday } from "@/lib/domain/dates";
import { splitCommission } from "@/lib/domain/money";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";

/**
 * Operator reads. Everything goes through the operator's own session, so RLS
 * limits results to routes and jobs assigned to them.
 */
export type Stop = {
  jobId: string; position: number; status: string; jobType: string; binCount: number; earnPence: number;
  address: string; postcode: string; town: string; lat: number | null; lng: number | null;
  instructions: string | null; hazards: string | null; gateCode: string | null; completedAt: string | null; productName: string | null; requestId: string | null; requiresPhoto: boolean;
};
export type RouteDay = { routeId: string; name: string; date: string; status: string; stops: Stop[]; estimatedMinutes: number | null };

type JobRow = {
  id: string; status: string; job_type: string; request_id: string | null; bin_count: number; gross_value_pence: number; commission_bps: number; completed_at: string | null;
  properties: { id: string; address_line1: string; postcode: string; town: string; lat: number | null; lng: number | null; property_access_instructions: { instructions: string | null; hazards: string | null; gate_code: string | null } | null } | null;
  service_products: { name: string; requires_photo: boolean } | null;
};

const JOB_SELECT = "id,status,job_type,request_id,bin_count,gross_value_pence,commission_bps,completed_at, service_products(name,requires_photo), properties(id,address_line1,postcode,town,lat,lng, property_access_instructions(instructions,hazards,gate_code))";

function toStop(j: JobRow, position: number): Stop {
  const p = j.properties;
  const a = p?.property_access_instructions;
  return {
    jobId: j.id, position, status: j.status, jobType: j.job_type, binCount: j.request_id ? 0 : j.bin_count,
    earnPence: splitCommission(Number(j.gross_value_pence), j.commission_bps).operator,
    address: p?.address_line1 ?? "", postcode: p?.postcode ?? "", town: p?.town ?? "", lat: p?.lat ?? null, lng: p?.lng ?? null,
    instructions: a?.instructions ?? null, hazards: a?.hazards ?? null, gateCode: a?.gate_code ?? null,
    completedAt: j.completed_at, productName: j.job_type === "one_off" || j.request_id ? j.service_products?.name ?? null : null, requestId: j.request_id, requiresPhoto: j.service_products?.requires_photo ?? true,
  };
}

export const getRoutesOn = cache(async (operatorId: string, date: string): Promise<RouteDay[]> => {
  const db = await createClient();
  const routes = await must(db.from("routes").select("id,service_date,status,estimated_duration_minutes, route_templates(name), route_stops(position, jobs(" + JOB_SELECT + "))")
    .eq("operator_id", operatorId).eq("service_date", date).order("created_at"));
  return (routes as unknown as { id: string; service_date: string; status: string; estimated_duration_minutes: number | null; route_templates: { name: string } | null; route_stops: { position: number; jobs: JobRow | null }[] }[])
    .map((r) => ({
      routeId: r.id, name: r.route_templates?.name ?? "Route", date: r.service_date, status: r.status, estimatedMinutes: r.estimated_duration_minutes,
      stops: r.route_stops.filter((s) => s.jobs && s.jobs.status !== "cancelled").sort((a, b) => a.position - b.position).map((s) => toStop(s.jobs!, s.position)),
    }));
});

export async function getNextRoute(operatorId: string, after: string) {
  const db = await createClient();
  const { data } = await db.from("routes").select("id,service_date, route_templates(name), route_stops(count)")
    .eq("operator_id", operatorId).gt("service_date", after).order("service_date").limit(1).maybeSingle();
  if (!data) return null;
  return { date: data.service_date, name: (data.route_templates as unknown as { name: string } | null)?.name ?? "Route", jobs: (data.route_stops as unknown as { count: number }[])[0]?.count ?? 0 };
}

export async function getJobForOperator(operatorId: string, jobId: string) {
  const db = await createClient();
  const { data: job } = await db.from("jobs").select(JOB_SELECT + ",operator_id,service_date,route_id,property_id, route_stops(position,route_id)").eq("id", jobId).maybeSingle();
  const j = job as unknown as (JobRow & { operator_id: string; service_date: string; route_id: string | null; route_stops: { position: number; route_id: string } | null }) | null;
  if (!j || j.operator_id !== operatorId) return null;
  const [total, last] = await Promise.all([
    j.route_id ? db.from("route_stops").select("id", { count: "exact", head: true }).eq("route_id", j.route_id).then((r) => r.count ?? 0) : Promise.resolve(0),
    db.from("jobs").select("service_date,status,failure_reason").eq("property_id", j.properties?.id ?? "").lt("service_date", j.service_date)
      .in("status", ["completed", "failed"]).order("service_date", { ascending: false }).limit(1).maybeSingle().then((r) => r.data),
  ]);
  return { ...toStop(j, j.route_stops?.position ?? 0), serviceDate: j.service_date, routeTotal: total, last };
}

/** Week runs Monday to Sunday, UK time. */
export function weekBounds(today = ukToday()) {
  const start = addDays(today, 1 - isoWeekday(today));
  return { start, end: addDays(start, 6) };
}

export async function getEarnings(operatorId: string) {
  const db = await createClient();
  const today = ukToday();
  const { start } = weekBounds(today);
  const [earnings, payouts, account, settings] = await Promise.all([
    must(db.from("operator_earnings").select("operator_share_pence,platform_share_pence,gross_pence,commission_bps,status,created_at, jobs(service_date,bin_count,job_type,request_id,service_products(name))")
      .eq("operator_id", operatorId).gte("created_at", addDays(start, -60)).order("created_at", { ascending: false })),
    must(db.from("operator_payouts").select("amount_pence,status,arrival_date,bank_last4,created_at").eq("operator_id", operatorId).order("created_at", { ascending: false }).limit(5)),
    must(db.from("operator_payout_accounts").select("payouts_enabled,details_submitted,bank_last4,requirements_due").eq("operator_id", operatorId).maybeSingle()),
    must(db.from("platform_settings").select("commission_bps").single()),
  ]);
  type E = { operator_share_pence: number; gross_pence: number; commission_bps: number; status: string; jobs: { service_date: string; bin_count: number; job_type: string; request_id: string | null; service_products: { name: string } | null } | null };
  const rows = earnings as unknown as E[];
  const live = rows.filter((e) => e.status !== "reversed");
  const sum = (xs: E[]) => xs.reduce((s, e) => s + Number(e.operator_share_pence), 0);
  const inWeek = live.filter((e) => (e.jobs?.service_date ?? "") >= start);
  return {
    week: sum(inWeek), today: sum(live.filter((e) => e.jobs?.service_date === today)), jobsThisWeek: inWeek.length,
    pending: sum(live.filter((e) => e.status === "pending" || e.status === "available")),
    paid: sum(inWeek.filter((e) => e.status === "transferred" || e.status === "transferring")),
    example: rows.find((e) => e.jobs?.job_type === "subscription_clean" && !e.jobs.request_id) ?? null, transactions: rows.slice(0, 50),
    commissionBps: settings.commission_bps, payouts, account, weekStart: start,
  };
}

export async function getOperatorProfile(operatorId: string) {
  const db = await createClient();
  const [op, profile, account, coverage] = await Promise.all([
    must(db.from("operator_profiles").select("*").eq("user_id", operatorId).single()),
    must(db.from("profiles").select("full_name,email,phone").eq("id", operatorId).single()),
    must(db.from("operator_payout_accounts").select("*").eq("operator_id", operatorId).maybeSingle()),
    must(db.from("operator_coverage").select("active, service_areas(name)").eq("operator_id", operatorId).eq("active", true)),
  ]);
  return { op, profile, account, areas: (coverage as unknown as { service_areas: { name: string } | null }[]).map((c) => c.service_areas?.name.split(":")[0] ?? "").filter(Boolean) };
}
