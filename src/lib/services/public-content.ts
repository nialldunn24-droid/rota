import "server-only";
import { cache } from "react";
import { createAdminClient } from "@/lib/supabase/admin";
import { ukToday } from "@/lib/domain/dates";

const today = () => ukToday();

/**
 * Public, aggregate-only data for marketing pages. Everything shown on the
 * website (prices, coverage) comes from the database, never from constants.
 */
export const getStandardPricing = cache(async () => {
  const db = createAdminClient();
  const [{ data: table, error }, { data: rule }] = await Promise.all([
    db.rpc("price_table", { p_sector: "" }),
    db.from("pricing_rules").select("extra_bin_pence, service_products!inner(slug)")
      .eq("service_products.slug", "wheelie-bin-clean").not("min_bins", "is", null).gt("extra_bin_pence", 0)
      .lte("effective_from", today()).or(`effective_to.is.null,effective_to.gt.${today()}`)
      .order("min_bins", { ascending: false }).order("effective_from", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (error) throw new Error(error.message);
  const rows = table as unknown as { bins: number; monthly_price_pence: number }[];
  const byBins = new Map(rows.map((r) => [r.bins, Number(r.monthly_price_pence)]));
  return { one: byBins.get(1)!, two: byBins.get(2)!, three: byBins.get(3)!, extraBin: rule?.extra_bin_pence ? Number(rule.extra_bin_pence) : null };
});

export const getOneOffServices = cache(async () => {
  const db = createAdminClient();
  const { data, error } = await db.from("service_products").select("id,slug,name,description,kind,pricing_rules(one_off_price_pence,effective_from,effective_to)")
    .eq("kind", "one_off").eq("active", true).order("name");
  if (error) throw new Error(error.message);
  return (data ?? []).map((p) => {
    const t = today();
    const current = (p.pricing_rules ?? []).filter((r) => r.one_off_price_pence && r.effective_from <= t && (!r.effective_to || r.effective_to > t))
      .sort((a, b) => b.effective_from.localeCompare(a.effective_from));
    const prices = current.length ? [Number(current[0]!.one_off_price_pence)] : [];
    return { id: p.id, slug: p.slug, name: p.name, description: p.description, fromPence: prices.length ? Math.min(...prices) : null };
  });
});

export type CoverageDistrict = { district: string; name: string; status: "active" | "coming_soon" };

export const getCoverage = cache(async (): Promise<CoverageDistrict[]> => {
  const db = createAdminClient();
  const { data, error } = await db.from("service_areas").select("district,name,status").in("status", ["active", "waitlist"]);
  if (error) throw new Error(error.message);
  const by = new Map<string, CoverageDistrict>();
  for (const a of data ?? []) {
    const cur = by.get(a.district);
    const status = a.status === "active" ? "active" : "coming_soon";
    if (!cur || (status === "active" && cur.status !== "active")) by.set(a.district, { district: a.district, name: a.name.split(":")[0]!.replace(/\s*\(.*\)$/, "").trim(), status });
  }
  return [...by.values()].sort((a, b) => (a.status === b.status ? a.district.localeCompare(b.district) : a.status === "active" ? -1 : 1));
});

export const getSupportContact = cache(async () => {
  const db = createAdminClient();
  const { data } = await db.from("platform_settings").select("support_email,support_phone").maybeSingle();
  return { email: data?.support_email ?? null, phone: data?.support_phone ?? null };
});

export const getPublicPolicies = cache(async () => {
  const db = createAdminClient();
  const { data, error } = await db.from("platform_settings")
    .select("service_interval_days,skip_cutoff_hours,max_skips_per_year,one_off_cancel_cutoff_hours").single();
  if (error) throw new Error(error.message);
  return { intervalWeeks: Math.round(data.service_interval_days / 7), ...data };
});
