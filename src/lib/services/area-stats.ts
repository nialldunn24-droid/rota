import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

/** Live social proof for the funnel: neighbours on the same postcode, and route fill. */
export async function areaStats(postcode: string, routeTemplateId: string | null, date: string | null) {
  const db = createAdminClient();
  const { count } = await db.from("subscriptions").select("id, properties!inner(postcode)", { count: "exact", head: true })
    .eq("status", "active").eq("properties.postcode", postcode);
  let bookedPct: number | null = null;
  if (routeTemplateId && date) {
    const [cap, booked] = await Promise.all([
      db.rpc("route_daily_capacity", { p_template: routeTemplateId, p_date: date }),
      db.rpc("route_booked_jobs", { p_template: routeTemplateId, p_date: date }),
    ]);
    const c = Number(cap.data ?? 0);
    if (c > 0) bookedPct = Math.min(100, Math.round((Number(booked.data ?? 0) / c) * 100));
  }
  return { neighbours: count ?? 0, bookedPct };
}
