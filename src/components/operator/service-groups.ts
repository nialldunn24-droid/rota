import type { PartnerSetup } from "@/lib/services/partner";
import type { ServiceRow } from "./partner-forms";

export function serviceGroups(s: PartnerSetup): { name: string; rows: ServiceRow[] }[] {
  return s.catalogue.map((c) => ({ name: c.name, rows: c.services.map((p) => {
    const m = s.services.find((x) => x.product_id === p.id);
    return { id: p.id, name: p.name, bookingType: p.booking_type, pricing: p.pricing_source, unit: p.unit_label, included: p.included_units, bps: s.commission.get(p.id) ?? 0,
      mine: m ? { status: m.status === "pending" ? "review" : m.status, active: m.active, base: m.base_price_pence === null ? null : Number(m.base_price_pence), unit: Number(m.unit_price_pence), oneOff: m.accepts_one_off, recurring: m.accepts_recurring } : null };
  }) }));
}
