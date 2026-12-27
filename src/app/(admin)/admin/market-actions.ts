"use server";
import { redirect } from "next/navigation";
import { adminAct, friendlyDbError, num, pence, str } from "@/lib/admin/act";
import { assertRole } from "@/lib/auth/session";
import { isISODate, ukToday } from "@/lib/domain/dates";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/types/database";

/* Marketplace administration. The role is checked here and again inside each database function, which also writes the audit log. */
const err = (e: { message: string } | null) => (e ? e.message : null);
const lines = (f: FormData, k: string) => str(f, k).split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 20);
const on = (f: FormData, k: string) => f.get(k) === "on";
const slugify = (s: string) => s.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
const orNull = (v: string) => (v || null) as unknown as string;

// Services -----------------------------------------------------------------------
export async function saveCategory(f: FormData) {
  await adminAct({ back: "/admin/services", ok: "Category saved.", revalidate: ["/admin/services", "/", "/services"] }, async () => {
    const name = str(f, "name");
    if (name.length < 2) return "Name the category.";
    const p = { slug: slugify(name), name, description: str(f, "description"), icon: str(f, "icon") || "home", sort_order: num(f, "sort_order") || 100, active: on(f, "active") };
    return err((await (await createClient()).rpc("admin_save_category", { p_id: orNull(str(f, "id")), p })).error);
  });
}
export async function setCategoryRequirements(f: FormData) {
  await adminAct({ back: "/admin/services", ok: "Partner requirements saved." }, async () => err((await (await createClient()).rpc("admin_set_requirements", { p_category: str(f, "category"), p_product: orNull(""), p_keys: f.getAll("keys").map(String) })).error));
}

export async function saveService(f: FormData) {
  await assertRole("admin");
  const id = str(f, "id"), name = str(f, "name"), target = id ? `/admin/services/${id}` : "/admin/services/new";
  const fail = (m: string): never => redirect(`${target}?error=${encodeURIComponent(m)}`);
  if (name.length < 2) fail("Name the service.");
  if (!str(f, "category_id")) fail("Choose a category.");
  const image = str(f, "image_url");
  if (image && !/^(\/|https:\/\/)/.test(image)) fail("The image must start with / or https://.");
  const whole = (k: string, fallback: number) => { const v = str(f, k); return v === "" ? fallback : /^\d+$/.test(v) ? Number(v) : NaN; };
  const n = { included_units: whole("included_units", 1), offer_expiry_hours: whole("offer_expiry_hours", 24), sort_order: whole("sort_order", 100) };
  if (Object.values(n).some(Number.isNaN)) fail("Use whole numbers for units, hours and order.");
  const p = {
    category_id: str(f, "category_id"), slug: slugify(name), name, short_description: str(f, "short_description"), description: str(f, "description"), image_url: image, booking_type: str(f, "booking_type"), pricing_source: str(f, "pricing_source"),
    unit_label: str(f, "unit_label"), ...n, distribution: str(f, "distribution"), lead_days: str(f, "lead_days"), cancel_cutoff_hours: str(f, "cancel_cutoff_hours"), requires_photo: on(f, "requires_photo"), includes: lines(f, "includes"), excludes: lines(f, "excludes"), featured: on(f, "featured"),
  };
  const { data, error } = await (await createClient()).rpc("admin_save_product", { p_id: orNull(id), p: p as unknown as Json });
  if (error || !data) fail(friendlyDbError(error?.message ?? "Couldn't save"));
  redirect(`/admin/services/${data}?ok=${encodeURIComponent(id ? "Service saved." : "Service created. Add its price, frequencies and questions, then turn it on.")}`);
}
const svc = (f: FormData) => `/admin/services/${str(f, "product")}`;
export async function setServiceActive(f: FormData) {
  const active = str(f, "active") === "true";
  await adminAct({ back: svc(f), ok: active ? "Service is live." : "Service turned off. Existing bookings carry on.", revalidate: ["/admin/services", "/", "/services"] }, async () => err((await (await createClient()).rpc("admin_set_product_active", { p_id: str(f, "product"), p_active: active })).error));
}
export async function setServicePrice(f: FormData) {
  await adminAct({ back: svc(f), ok: "Price saved. Existing bookings keep their price." }, async () => {
    const base = pence(f, "base"), unit = str(f, "unit") ? pence(f, "unit") : 0;
    if (!Number.isInteger(base) || base < 100 || !Number.isInteger(unit) || unit < 0) return "Enter prices like 45.00.";
    return err((await (await createClient()).rpc("admin_set_service_price", { p_product: str(f, "product"), p_base: base, p_unit: unit })).error);
  });
}
export async function saveFrequency(f: FormData) {
  await adminAct({ back: svc(f), ok: "Frequency saved." }, async () => {
    const days = num(f, "interval"), pct = num(f, "percent");
    if (!Number.isInteger(days) || days < 7 || days > 366) return "Days between visits must be 7 to 366.";
    if (!(pct >= 10 && pct <= 300)) return "Price must be 10% to 300% of the standard price.";
    return err((await (await createClient()).rpc("admin_save_frequency", { p_product: str(f, "product"), p_interval: days, p_label: str(f, "label"), p_price_bps: Math.round(pct * 100), p_active: on(f, "active") })).error);
  });
}
/** Options are typed one per line. "Large = 130%" makes the option change the price. */
export async function saveQuestion(f: FormData) {
  await adminAct({ back: svc(f), ok: "Question saved." }, async () => {
    const label = str(f, "label"), kind = str(f, "kind");
    if (label.length < 2) return "Write the question.";
    const seen = new Set<string>(); let bad = "";
    const options = lines(f, "options").map((l) => {
      const m = /^(.*?)\s*(?:=\s*(\d{1,3}(?:\.\d)?)\s*%)?$/.exec(l)!, text = m[1]!.trim(), value = slugify(text).replace(/-/g, "_");
      if (!value || seen.has(value)) bad = `Option "${l}" is empty or repeated.`;
      seen.add(value);
      return { value, label: text, ...(m[2] ? { price_bps: Math.round(Number(m[2]) * 100) } : {}) };
    });
    if (bad) return bad;
    if (["select", "multiselect"].includes(kind) && options.length < 2) return "Add at least two options, one per line.";
    const priced = options.some((o) => "price_bps" in o);
    if (priced && kind !== "select") return "Only a pick-one question can change the price.";
    const p = { key: slugify(label).replace(/-/g, "_").replace(/^[^a-z]+/, "").slice(0, 40), label, help: str(f, "help"), kind, options: ["select", "multiselect"].includes(kind) ? options.map((o) => (priced ? { price_bps: 10000, ...o } : o)) : [], required: on(f, "required"),
      min_value: str(f, "min_value"), max_value: str(f, "max_value"), price_role: priced ? "multiplier" : kind === "number" && on(f, "quantity") ? "quantity" : "none", sort_order: num(f, "sort_order") || 100, active: !str(f, "id") || on(f, "active") };
    return err((await (await createClient()).rpc("admin_save_question", { p_id: orNull(str(f, "id")), p_product: str(f, "product"), p: p as unknown as Json })).error);
  });
}
export async function setServiceRequirements(f: FormData) {
  await adminAct({ back: svc(f), ok: "Extra requirements saved." }, async () => err((await (await createClient()).rpc("admin_set_requirements", { p_category: orNull(""), p_product: str(f, "product"), p_keys: f.getAll("keys").map(String) })).error));
}

// Commission ---------------------------------------------------------------------
export async function setCommission(f: FormData) {
  const back = str(f, "back");
  await adminAct({ back: /^\/admin\/(services|operators)\/[0-9a-f-]{36}$/.test(back) ? back : "/admin/services", ok: "Commission saved. It applies to bookings accepted from that date; earlier ones keep their rate." }, async () => {
    const v = str(f, "percent"), pct = Number(v), from = str(f, "from") || ukToday();
    if (v && !(pct >= 0 && pct <= 100)) return "Commission must be 0 to 100%.";
    if (!isISODate(from)) return "Pick a start date.";
    return err((await (await createClient()).rpc("admin_set_commission", { p_product: orNull(str(f, "product")), p_operator: orNull(str(f, "operator")), p_bps: (v ? Math.round(pct * 100) : null) as number, p_effective_from: from, p_note: orNull(str(f, "note")) })).error);
  });
}

// Partners -----------------------------------------------------------------------
export async function setPartnerCheck(f: FormData) {
  const id = str(f, "operator"), status = str(f, "status");
  await adminAct({ back: `/admin/operators/${id}`, ok: status === "verified" ? "Marked as verified." : "Check updated." }, async () => {
    if (!["verified", "rejected"].includes(status)) return "Unknown status.";
    return err((await (await createClient()).rpc("admin_set_partner_check", { p_operator: id, p_requirement: str(f, "requirement"), p_status: status, p_expires: orNull(str(f, "expires")), p_note: orNull(str(f, "note")) })).error);
  });
}
export async function setPartnerService(f: FormData) {
  const id = str(f, "operator"), status = str(f, "status");
  await adminAct({ back: `/admin/operators/${id}`, ok: "Service updated." }, async () => (["approved", "rejected"].includes(status) ? err((await (await createClient()).rpc("admin_set_partner_service", { p_operator: id, p_product: str(f, "product"), p_status: status })).error) : "Unknown status."));
}
export async function returnApplication(f: FormData) {
  const id = str(f, "operator");
  await adminAct({ back: `/admin/operators/${id}`, ok: "Sent back with your note." }, async () => err((await (await createClient()).rpc("admin_return_application", { p_operator: id, p_note: str(f, "note") })).error));
}

// Bookings, cases, reviews, regions --------------------------------------------------
export async function assignBooking(f: FormData) {
  const id = str(f, "request");
  await adminAct({ back: `/admin/bookings/${id}`, ok: "Partner assigned. Both sides have been told." }, async () => (str(f, "operator") ? err((await (await createClient()).rpc("admin_assign_booking", { p_request: id, p_operator: str(f, "operator"), p_reason: str(f, "reason") })).error) : "Choose a partner."));
}
export async function adminCancelBooking(f: FormData) {
  const id = str(f, "request");
  await adminAct({ back: `/admin/bookings/${id}`, ok: "Booking cancelled." }, async () => (str(f, "reason") ? err((await (await createClient()).rpc("cancel_booking", { p_request: id, p_reason: `ROTA: ${str(f, "reason")}` })).error) : "Give a reason."));
}
export async function messageBooking(f: FormData) {
  const id = str(f, "request");
  await adminAct({ back: `/admin/bookings/${id}`, ok: "Message sent to both sides." }, async () => (str(f, "body") ? err((await (await createClient()).rpc("send_booking_message", { p_request: id, p_body: str(f, "body").slice(0, 2000) })).error) : "Write a message first."));
}
export async function updateTicket(f: FormData) {
  const id = str(f, "ticket"), status = str(f, "status");
  await adminAct({ back: `/admin/tickets/${id}`, ok: "Case updated." }, async () => (["open", "in_progress", "resolved"].includes(status) ? err((await (await createClient()).rpc("admin_update_ticket", { p_ticket: id, p_status: status, p_message: str(f, "message").slice(0, 4000), p_internal: on(f, "internal") })).error) : "Unknown status."));
}
export async function setReviewStatus(f: FormData) {
  await adminAct({ back: "/admin/reviews", ok: "Review updated." }, async () => err((await (await createClient()).rpc("admin_set_review_status", { p_review: str(f, "review"), p_status: str(f, "status"), p_reason: str(f, "reason") })).error));
}
export async function saveRegion(f: FormData) {
  await adminAct({ back: "/admin/coverage", ok: "Region saved.", revalidate: ["/admin/coverage", "/areas"] }, async () => {
    const name = str(f, "name"), status = str(f, "status");
    if (name.length < 2) return "Name the region.";
    return err((await (await createClient()).rpc("admin_save_region", { p_id: orNull(str(f, "id")), p_slug: slugify(name), p_name: name, p_districts: str(f, "districts").split(/[\s,]+/).filter(Boolean), p_status: status })).error);
  });
}
