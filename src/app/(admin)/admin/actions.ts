"use server";
import { redirect } from "next/navigation";
import { adminAct, num, pence, str } from "@/lib/admin/act";
import { assertRole } from "@/lib/auth/session";
import { isISODate, londonLocalToIso } from "@/lib/domain/dates";
import type { AudienceFilters } from "@/lib/services/campaigns";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { Enums, Json } from "@/types/database";

/*
 * Every action re-checks the caller's role (assertRole inside adminAct) and
 * then calls a database function as that user, which checks the role again
 * and writes the audit log. Nothing here trusts hidden form fields for
 * authorisation.
 */
const back = (f: FormData, fallback: string) => { const b = str(f, "back"); return b.startsWith("/admin") ? b : fallback; };
const err = (e: { message: string } | null) => (e ? e.message : null);

// Coverage ---------------------------------------------------------------------
export async function setAreaStatus(f: FormData) {
  const status = str(f, "status") as Enums<"coverage_status">;
  await adminAct({ back: back(f, "/admin/coverage"), ok: `Area set to ${status}.` }, async () => {
    if (!["inactive", "waitlist", "active", "paused"].includes(status)) return "Unknown status.";
    const db = await createClient();
    return err((await db.rpc("set_area_status", { p_area: str(f, "area"), p_status: status, p_reason: str(f, "reason") || undefined })).error);
  });
}

export async function assignAreaOperator(f: FormData) {
  await adminAct({ back: back(f, "/admin/coverage"), ok: "Operator coverage confirmed." }, async () => {
    const db = await createClient();
    return err((await db.rpc("assign_area_operator", { p_area: str(f, "area"), p_operator: str(f, "operator") })).error);
  });
}

export async function setRouteCapacity(f: FormData) {
  const cap = num(f, "capacity");
  await adminAct({ back: back(f, "/admin/coverage"), ok: "Capacity saved." }, async () => {
    if (!Number.isInteger(cap) || cap < 0 || cap > 500) return "Capacity must be a whole number from 0 to 500.";
    const db = await createClient();
    return err((await db.rpc("set_route_capacity", { p_template: str(f, "template"), p_capacity: cap })).error);
  });
}

export async function createArea(f: FormData) {
  await adminAct({ back: "/admin/coverage", ok: "Area created. Assign an operator, then open it." }, async () => {
    const sector = str(f, "sector").toUpperCase().replace(/\s+/g, " ");
    if (!/^[A-Z]{1,2}[0-9][0-9A-Z]? [0-9]$/.test(sector)) return "Enter a postcode sector like DH6 1.";
    if (!str(f, "name")) return "Give the area a name.";
    const db = await createClient();
    return err((await db.rpc("admin_create_area", { p_sector: sector, p_name: str(f, "name"), p_route_template: str(f, "template") || (null as unknown as string) })).error);
  });
}

export async function setAreaRoute(f: FormData) {
  await adminAct({ back: back(f, "/admin/coverage"), ok: "Route linked." }, async () => {
    const db = await createClient();
    return err((await db.rpc("admin_set_area_route", { p_area: str(f, "area"), p_route_template: str(f, "template") })).error);
  });
}

export async function createRouteTemplate(f: FormData) {
  const weekday = num(f, "weekday"), cap = num(f, "capacity");
  await adminAct({ back: "/admin/coverage", ok: "Route created." }, async () => {
    if (!str(f, "name")) return "Name the route.";
    if (!(weekday >= 1 && weekday <= 7)) return "Pick a weekday.";
    if (!Number.isInteger(cap) || cap < 1 || cap > 500) return "Capacity must be 1 to 500 jobs a day.";
    const backup = str(f, "backup");
    if (backup && backup === str(f, "operator")) return "Backup operator must be different.";
    const db = await createClient();
    return err((await db.rpc("admin_create_route_template", { p_name: str(f, "name"), p_weekday: weekday, p_operator: str(f, "operator") || (null as unknown as string),
      p_backup: backup || (null as unknown as string), p_daily_capacity: cap })).error);
  });
}

// Routes and jobs --------------------------------------------------------------
export async function reassignRoute(f: FormData) {
  await adminAct({ back: back(f, "/admin/routes"), ok: "Route reassigned. The operator has been told." }, async () => {
    if (!str(f, "reason")) return "Give a reason.";
    const db = await createClient();
    return err((await db.rpc("reassign_route", { p_route: str(f, "route"), p_operator: str(f, "operator"), p_reason: str(f, "reason") })).error);
  });
}

export async function moveStop(f: FormData) {
  await adminAct({ back: back(f, "/admin/routes"), ok: "Stop moved." }, async () => {
    const db = await createClient();
    return err((await db.rpc("move_route_stop", { p_stop: str(f, "stop"), p_new_position: num(f, "position") })).error);
  });
}

export async function recalculateRoute(f: FormData) {
  await adminAct({ back: back(f, "/admin/routes"), ok: "Route order recalculated." }, async () => {
    // Internal function with no caller check of its own: adminAct has just confirmed the admin role.
    return err((await createAdminClient().rpc("recalculate_route", { p_route: str(f, "route") })).error);
  });
}

export async function moveJob(f: FormData) {
  const date = str(f, "date");
  await adminAct({ back: back(f, "/admin/jobs"), ok: "Job moved and the customer notified.", revalidate: ["/admin/jobs", "/admin/routes"] }, async () => {
    if (!isISODate(date)) return "Pick a date.";
    if (!str(f, "reason")) return "Give a reason.";
    const db = await createClient();
    return err((await db.rpc("admin_move_job", { p_job: str(f, "job"), p_date: date, p_reason: str(f, "reason") })).error);
  });
}

// Reschedule -------------------------------------------------------------------
export async function previewReschedule(f: FormData) {
  await assertRole("admin");
  const date = str(f, "date"), shift = num(f, "shift"), reason = str(f, "reason");
  const routes = f.getAll("routes").map(String).filter(Boolean);
  const q = new URLSearchParams({ date, shift: String(shift), reason });
  if (!isISODate(date) || !Number.isInteger(shift) || shift === 0 || Math.abs(shift) > 14 || !reason) {
    redirect(`/admin/reschedule?${q}&error=${encodeURIComponent("Choose a date, a shift of 1 to 14 days and a reason.")}`);
  }
  const db = await createClient();
  const { data, error } = await db.rpc("preview_reschedule", { p_reason: reason, p_date: date, p_shift_days: shift, p_route_templates: routes });
  if (error || !data) redirect(`/admin/reschedule?${q}&error=${encodeURIComponent(error?.message ?? "Preview failed")}`);
  redirect(`/admin/reschedule/${data}`);
}

export async function toggleRescheduleItem(f: FormData) {
  await adminAct({ back: back(f, "/admin/reschedule"), ok: "Updated." }, async () => {
    const db = await createClient();
    return err((await db.rpc("set_reschedule_item", { p_item: str(f, "item"), p_include: str(f, "include") === "true" })).error);
  });
}

export async function applyReschedule(f: FormData) {
  const batch = str(f, "batch");
  await adminAct({ back: `/admin/reschedule/${batch}`, ok: "Jobs moved. Messages are queued and go out after the undo window." }, async () => {
    if (str(f, "confirm") !== "yes") return "Tick the confirmation box first.";
    const db = await createClient();
    return err((await db.rpc("apply_reschedule", { p_batch: batch, p_customer_message: str(f, "customer_message"), p_operator_message: str(f, "operator_message") })).error);
  });
}

export async function undoReschedule(f: FormData) {
  const batch = str(f, "batch");
  await adminAct({ back: `/admin/reschedule/${batch}`, ok: "Reschedule undone. No messages were sent." }, async () => {
    const db = await createClient();
    return err((await db.rpc("undo_reschedule", { p_batch: batch })).error);
  });
}

// Customers and subscriptions ---------------------------------------------------
export async function addCustomerNote(f: FormData) {
  const id = str(f, "customer");
  await adminAct({ back: `/admin/customers/${id}`, ok: "Note added." }, async () => {
    if (!str(f, "body")) return "Write a note first.";
    const db = await createClient();
    return err((await db.rpc("admin_add_customer_note", { p_customer: id, p_body: str(f, "body").slice(0, 2000) })).error);
  });
}

export async function adminCancelSubscription(f: FormData) {
  await adminAct({ back: back(f, "/admin/subscriptions"), ok: "Subscription cancelled. The Direct Debit will be cancelled with GoCardless.", revalidate: ["/admin/subscriptions", "/admin/customers"] }, async () => {
    if (!str(f, "reason")) return "Give a reason.";
    const db = await createClient();
    return err((await db.rpc("cancel_subscription", { p_sub: str(f, "subscription"), p_reason: `admin: ${str(f, "reason")}` })).error);
  });
}

export async function adminChangeBins(f: FormData) {
  const bins = num(f, "bins");
  await adminAct({ back: back(f, "/admin/subscriptions"), ok: "Bins changed. New price applies from the next payment.", revalidate: ["/admin/subscriptions", "/admin/customers"] }, async () => {
    if (!Number.isInteger(bins) || bins < 1 || bins > 10) return "Bins must be 1 to 10.";
    const db = await createClient();
    return err((await db.rpc("change_bin_count", { p_sub: str(f, "subscription"), p_bins: bins })).error);
  });
}

export async function adminCancelOrder(f: FormData) {
  await adminAct({ back: back(f, "/admin/jobs"), ok: "One-off cancelled." }, async () => {
    const db = await createClient();
    return err((await db.rpc("cancel_service_order", { p_order: str(f, "order") })).error);
  });
}

// Operators --------------------------------------------------------------------
export async function setOperatorCheck(f: FormData) {
  const id = str(f, "operator");
  await adminAct({ back: `/admin/operators/${id}`, ok: "Check updated.", revalidate: ["/admin/operators"] }, async () => {
    const db = await createClient();
    return err((await db.rpc("admin_set_operator_check", { p_operator: id, p_check: str(f, "check"), p_verified: str(f, "verified") === "true" })).error);
  });
}

export async function setOperatorStatus(f: FormData) {
  const id = str(f, "operator");
  const status = str(f, "status") as Enums<"operator_status">;
  await adminAct({ back: `/admin/operators/${id}`, ok: `Operator ${status}.`, revalidate: ["/admin/operators"] }, async () => {
    if (!["approved", "suspended", "offboarded"].includes(status)) return "Unknown status.";
    const db = await createClient();
    return err((await db.rpc("admin_set_operator_status", { p_operator: id, p_status: status, p_reason: str(f, "reason") || undefined })).error);
  });
}

// Settings and pricing -----------------------------------------------------------
const INT_SETTINGS = ["skip_cutoff_hours", "max_skips_per_year", "booking_lead_days", "payment_failures_before_pause", "reschedule_undo_minutes", "one_off_cancel_cutoff_hours", "earning_release_days"] as const;

export async function saveSettings(f: FormData) {
  await adminAct({ back: "/admin/settings", ok: "Settings saved." }, async () => {
    const changes: Record<string, string | number> = {};
    for (const k of INT_SETTINGS) {
      const v = num(f, k);
      if (!Number.isInteger(v) || v < 0) return `${k.replace(/_/g, " ")} must be a whole number.`;
      changes[k] = v;
    }
    const commission = Number(str(f, "commission_percent"));
    if (!(commission >= 0 && commission <= 100)) return "Commission must be 0 to 100%.";
    changes.commission_bps = Math.round(commission * 100);
    const buffer = Number(str(f, "capacity_buffer_percent"));
    if (!(buffer >= 0 && buffer <= 50)) return "Capacity buffer must be 0 to 50%.";
    changes.capacity_buffer_bps = Math.round(buffer * 100);
    const email = str(f, "support_email");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return "Enter a valid support email.";
    changes.support_email = email;
    changes.support_phone = str(f, "support_phone");
    const db = await createClient();
    return err((await db.rpc("admin_update_settings", { p_changes: changes as Json, p_reason: str(f, "reason") || undefined })).error);
  });
}

export async function setPrice(f: FormData) {
  const from = str(f, "effective_from");
  await adminAct({ back: "/admin/settings", ok: "Price scheduled. Existing subscriptions keep their current price." }, async () => {
    if (!isISODate(from)) return "Pick the date the price starts.";
    const kind = str(f, "kind");
    const minBins = kind === "subscription" ? num(f, "min_bins") : null;
    const monthly = kind === "subscription" ? pence(f, "monthly") : null;
    const extra = kind === "subscription" && str(f, "extra_bin") ? pence(f, "extra_bin") : 0;
    const oneOff = kind === "one_off" ? pence(f, "one_off") : null;
    if (kind === "subscription" && (!Number.isInteger(minBins) || (minBins as number) < 1 || Number.isNaN(monthly) || Number.isNaN(extra))) return "Enter bins and a monthly price like 12.00.";
    if (kind === "one_off" && Number.isNaN(oneOff)) return "Enter a price like 95.00.";
    const db = await createClient();
    return err((await db.rpc("admin_set_price", { p_product: str(f, "product"), p_min_bins: minBins as number, p_monthly: monthly as number,
      p_extra_bin: extra, p_one_off: oneOff as number, p_effective_from: from })).error);
  });
}

// Campaigns --------------------------------------------------------------------
export async function saveCampaign(f: FormData) {
  await assertRole("admin");
  const filters: AudienceFilters = {
    subscriptionStatuses: ["active"],
    districts: str(f, "districts").toUpperCase().split(/[\s,]+/).filter((d) => /^[A-Z]{1,2}[0-9][0-9A-Z]?$/.test(d)),
    routeTemplateIds: f.getAll("routes").map(String).filter(Boolean),
    excludeIfOrderedProductId: str(f, "product") || null,
    maxBins: str(f, "max_bins") ? num(f, "max_bins") : null,
  };
  const offer = str(f, "offer_price") ? pence(f, "offer_price") : null;
  const when = str(f, "scheduled_at");
  const id = str(f, "id");
  const target = id ? `/admin/campaigns/${id}` : "/admin/campaigns/new";
  if (when && !londonLocalToIso(when)) redirect(`${target}?error=${encodeURIComponent("Enter a valid send time.")}`);
  if (Number.isNaN(offer)) redirect(`${target}?error=${encodeURIComponent("Enter the offer price like 95.00, or leave it blank.")}`);
  const db = await createClient();
  const { data, error } = await db.rpc("admin_save_campaign", {
    p_id: (id || null) as unknown as string, p_name: str(f, "name"), p_product: (str(f, "product") || null) as unknown as string, p_offer_price: offer as number,
    p_channel: (str(f, "channel") === "sms" ? "sms" : "email"), p_subject: str(f, "subject") || (null as unknown as string), p_body: str(f, "body"),
    p_filters: filters as unknown as Json, p_scheduled_at: (when ? londonLocalToIso(when) : null) as unknown as string,
  });
  if (error || !data) redirect(`${target}?error=${encodeURIComponent(error?.message ?? "Couldn't save")}`);
  redirect(`/admin/campaigns/${data}?ok=${encodeURIComponent("Draft saved.")}`);
}
