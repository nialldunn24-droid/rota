"use server";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionResult } from "@/app/(consumer)/account/actions";
import { requireUser, assertRole } from "@/lib/auth/session";
import { bookingError } from "@/lib/domain/booking-errors";
import { isISODate } from "@/lib/domain/dates";
import { parsePounds } from "@/lib/domain/money";
import { locate } from "@/lib/services/catalogue";
import { PARTNER_TERMS_VERSION } from "@/lib/services/partner";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { emailSchema, uuidSchema } from "@/lib/validation/schemas";

/*
 * Partner self-service. Every write is a database function that acts on the caller's own
 * record; none of them accepts a commission rate, an approval or a verification result.
 */
type Db = Awaited<ReturnType<typeof createClient>>;
async function run(message: string, call: (db: Db) => PromiseLike<{ error: { message: string } | null }>): Promise<ActionResult> {
  await assertRole("operator");
  const { error } = await call(await createClient());
  if (error) return { ok: false, message: bookingError(error.message) };
  revalidatePath("/operator", "layout"); revalidatePath("/partners/apply");
  return { ok: true, message };
}
const nextStep = (form: FormData, r: ActionResult) => { const n = String(form.get("then") ?? ""); if (r.ok && /^[a-z]+$/.test(n)) redirect(`/partners/apply?step=${n}`); return r; };
const t = (max: number, min = 0, msg?: string) => z.string().trim().min(min, msg).max(max);

const business = z.object({
  business_name: t(120, 2, "Enter your business or trading name"), legal_form: z.enum(["sole_trader", "partnership", "limited_company", "llp", "other"], { error: "Choose how your business is set up" }),
  company_number: z.string().trim().toUpperCase().regex(/^([A-Z0-9]{8})?$/, "Company numbers have 8 characters"), vat_number: z.string().trim().max(14),
  contact_name: t(120, 2, "Enter a contact name"), contact_email: emailSchema, contact_phone: z.string().trim().min(10, "Enter a phone number").max(20).regex(/^[+\d\s()-]+$/, "Enter a phone number"),
  address_line1: t(200, 3, "Enter your business address"), address_line2: t(200), town: t(100, 2, "Enter a town"), description: t(1000, 30, "Describe your business in at least a sentence"),
  years_experience: z.string().regex(/^\d{0,2}$/, "Enter whole years"), website: z.union([z.literal(""), z.string().url("Enter a full web address, starting https://")]),
});
/** The first save turns a signed-in person into an applicant. It cannot make anyone an approved partner. */
export async function saveBusiness(_: ActionResult, form: FormData): Promise<ActionResult> {
  await requireUser();
  const d = business.safeParse(Object.fromEntries(form));
  if (!d.success) return { ok: false, message: d.error.issues[0]!.message };
  if (["limited_company", "llp"].includes(d.data.legal_form) && !d.data.company_number) return { ok: false, message: "Enter your company number" };
  const { error } = await (await createClient()).rpc("partner_save_business", { p: d.data });
  if (error) return { ok: false, message: bookingError(error.message) };
  revalidatePath("/operator", "layout"); revalidatePath("/partners/apply");
  return nextStep(form, { ok: true, message: "Saved." });
}

export async function saveService(_: ActionResult, form: FormData): Promise<ActionResult> {
  const product = uuidSchema.safeParse(form.get("product"));
  if (!product.success) return { ok: false, message: "Choose a service." };
  const on = (k: string) => form.get(k) === "on";
  const money = (k: string) => { const v = String(form.get(k) ?? "").trim(); if (!v) return null; try { return parsePounds(v); } catch { return NaN; } };
  const base = money("base"), unit = money("unit");
  if (form.get("priced") === "partner" && (base === null || Number.isNaN(base) || base < 100)) return { ok: false, message: "Enter your price, such as 45 or 45.50." };
  if (Number.isNaN(unit) || (unit ?? 0) < 0) return { ok: false, message: "Enter the extra price as pounds, such as 15." };
  if (!on("one_off") && !on("recurring")) return { ok: false, message: "Choose one-off jobs, regular jobs or both." };
  return run("Saved.", (db) => db.rpc("partner_save_service", { p_product: product.data, p_base: base as number, p_unit: unit as number, p_active: form.get("paused") !== "on", p_one_off: on("one_off"), p_recurring: on("recurring") }));
}
export async function removeService(product: string): Promise<ActionResult> {
  if (!uuidSchema.safeParse(product).success) return { ok: false, message: "Choose a service." };
  return run("Removed.", (db) => db.rpc("partner_remove_service", { p_product: product }));
}

export async function saveCoverage(_: ActionResult, form: FormData): Promise<ActionResult> {
  await assertRole("operator");
  const codes = String(form.get("codes") ?? "").split(/[,\n;]+/).map((c) => c.trim()).filter(Boolean), radius = String(form.get("radius") ?? "").trim(), base = String(form.get("base") ?? "").trim();
  if (!codes.length && !radius) return { ok: false, message: "Add at least one postcode area, or a radius from your base." };
  if (radius && !/^([1-9]|[1-5]\d|60)$/.test(radius)) return { ok: false, message: "Choose a radius from 1 to 60 miles." };
  let place: Awaited<ReturnType<typeof locate>> | null = null;
  if (base) {
    place = await locate(base);
    if (!place.ok) return { ok: false, message: "We can't find that base postcode." };
    if (radius && place.lat === null) return { ok: false, message: "Postcode lookup isn't answering, so we can't use a radius yet. List postcode areas instead, or try again shortly." };
  } else if (radius) return { ok: false, message: "Enter the postcode to measure from." };
  const p = place?.ok ? place : null;
  return nextStep(form, await run("Coverage saved.", (db) => db.rpc("partner_save_coverage", { p_codes: codes, p_radius: (radius ? Number(radius) : null) as number, p_base_postcode: (p?.postcode ?? null) as string, p_lat: (p?.lat ?? null) as number, p_lng: (p?.lng ?? null) as number })));
}

export async function saveAvailability(_: ActionResult, form: FormData): Promise<ActionResult> {
  const time = z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/), n = z.coerce.number().int().min(1).max(200);
  const d = z.object({ days: z.array(z.coerce.number().int().min(1).max(7)).min(1, "Choose at least one working day"), start: time, end: time, day: n, week: z.union([z.literal(""), n]) })
    .safeParse({ days: form.getAll("days"), start: form.get("start"), end: form.get("end"), day: form.get("max_day"), week: form.get("max_week") ?? "" });
  if (!d.success) return { ok: false, message: d.error.issues[0]!.message };
  if (d.data.start >= d.data.end) return { ok: false, message: "Finish time must be after start time." };
  return nextStep(form, await run("Availability saved.", (db) => db.rpc("partner_save_availability", { p_days: d.data.days, p_start: d.data.start, p_end: d.data.end, p_max_day: d.data.day, p_max_week: (d.data.week || null) as number, p_accepting: form.get("paused") !== "on" })));
}

/** A one-use upload link into the partner's own private folder, so large scans never pass through the web server. */
export async function documentUploadUrl(type: string): Promise<{ url?: string; path?: string; error?: string }> {
  const user = await assertRole("operator");
  const ext = ({ "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" } as Record<string, string>)[type];
  if (!ext) return { error: "Use a PDF, JPEG or PNG file." };
  const path = `${user.id}/${randomUUID()}.${ext}`;
  const { data, error } = await createAdminClient().storage.from("operator-documents").createSignedUploadUrl(path);
  return error || !data ? { error: "We couldn't start the upload. Try again." } : { url: data.signedUrl, path };
}
export async function addDocument(requirement: string, path: string, expires: string): Promise<ActionResult> {
  if (!/^[a-z_]{2,40}$/.test(requirement) || (expires && !isISODate(expires))) return { ok: false, message: "Check the expiry date." };
  return run("Uploaded. ROTA will check it.", (db) => db.rpc("partner_add_document", { p_requirement: requirement, p_path: path, p_expires: (expires || null) as string }));
}
export async function submitApplication(_: ActionResult, form: FormData): Promise<ActionResult> {
  if (form.get("terms") !== "on") return { ok: false, message: "Please accept the partner terms." };
  return run("Application sent.", (db) => db.rpc("partner_submit_application", { p_terms_version: PARTNER_TERMS_VERSION }));
}

export async function respondToOffer(offer: string, accept: boolean, reason: string): Promise<ActionResult> {
  if (!uuidSchema.safeParse(offer).success) return { ok: false, message: "We couldn't find that request." };
  return run(accept ? "It's yours." : "Declined. We'll ask someone else.", (db) => db.rpc("respond_to_offer", { p_offer: offer, p_accept: accept, p_reason: reason.slice(0, 300) }));
}
export async function partnerMoveVisit(job: string, date: string, reason: string): Promise<ActionResult> {
  if (!uuidSchema.safeParse(job).success || !isISODate(date)) return { ok: false, message: "Choose a date." };
  if (reason.trim().length < 3) return { ok: false, message: "Tell the customer why." };
  return run("Moved. The customer has been told.", (db) => db.rpc("reschedule_visit", { p_job: job, p_date: date, p_reason: reason.slice(0, 300) }));
}
export async function partnerMessage(_: ActionResult, form: FormData): Promise<ActionResult> {
  const d = z.object({ request: uuidSchema, body: t(2000, 1) }).safeParse(Object.fromEntries(form));
  if (!d.success) return { ok: false, message: "Write a message first." };
  return run("Sent.", (db) => db.rpc("send_booking_message", { p_request: d.data.request, p_body: d.data.body }));
}
export async function partnerReport(_: ActionResult, form: FormData): Promise<ActionResult> {
  await assertRole("operator");
  const o = Object.fromEntries(form);
  const d = z.object({ kind: z.enum(["cannot_attend", "access", "damage", "payment", "other"]), body: t(4000, 10), request: uuidSchema.optional(), job: uuidSchema.optional() }).safeParse({ ...o, request: o.request || undefined, job: o.job || undefined });
  if (!d.success) return { ok: false, message: "Tell us what happened in a sentence or two." };
  const { error } = await (await createClient()).rpc("open_ticket", { p_request: d.data.request as string, p_job: d.data.job as string, p_kind: d.data.kind, p_body: d.data.body });
  if (error) return { ok: false, message: bookingError(error.message) };
  revalidatePath("/operator/help");
  return { ok: true, message: "Sent. We'll reply here and by email." };
}
export async function partnerTicketReply(_: ActionResult, form: FormData): Promise<ActionResult> {
  const d = z.object({ ticket: uuidSchema, body: t(4000, 1) }).safeParse(Object.fromEntries(form));
  if (!d.success) return { ok: false, message: "Write a message first." };
  return run("Sent.", (db) => db.rpc("reply_ticket", { p_ticket: d.data.ticket, p_body: d.data.body }));
}
