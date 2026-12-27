"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth/session";
import { bookingError } from "@/lib/domain/booking-errors";
import { formatPence } from "@/lib/domain/money";
import { isISODate } from "@/lib/domain/dates";
import { isConfigured } from "@/lib/env";
import { startMandateSetup } from "@/lib/payments/gocardless/billing";
import { createOneOffCheckout } from "@/lib/payments/stripe/checkout";
import { locate } from "@/lib/services/catalogue";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation/schemas";
import type { ActionResult } from "./actions";

/*
 * Each action signs the user in, checks the input's shape, then calls a database
 * function as that user. The function checks ownership and every booking rule.
 */
const text = (max: number, min = 0) => z.string().trim().min(min).max(max);
const bad: ActionResult = { ok: false, message: "Check the details and try again." };

async function run(message: string, call: (db: Awaited<ReturnType<typeof createClient>>) => PromiseLike<{ error: { message: string } | null }>): Promise<ActionResult> {
  await requireUser();
  const { error } = await call(await createClient());
  if (error) return { ok: false, message: bookingError(error.message) };
  revalidatePath("/account", "layout");
  return { ok: true, message };
}

export async function pausePlan(sub: string, until: string): Promise<ActionResult> {
  if (!uuidSchema.safeParse(sub).success || !isISODate(until)) return { ok: false, message: "Choose a date." };
  return run("Paused. Visits start again after that date, and you won't be charged for any that don't happen.", (db) => db.rpc("pause_subscription", { p_sub: sub, p_until: until }));
}
export async function resumePlan(sub: string): Promise<ActionResult> {
  if (!uuidSchema.safeParse(sub).success) return bad;
  return run("Your visits are back on.", (db) => db.rpc("resume_subscription", { p_sub: sub }));
}
export async function frequencyPrice(sub: string, frequency: string): Promise<number | null> {
  await requireUser();
  if (!uuidSchema.safeParse(sub).success || !uuidSchema.safeParse(frequency).success) return null;
  const { data, error } = await (await createClient()).rpc("frequency_price", { p_sub: sub, p_frequency: frequency });
  return error ? null : Number(data);
}
export async function changeFrequency(sub: string, frequency: string, pence: number): Promise<ActionResult> {
  if (!uuidSchema.safeParse(sub).success || !uuidSchema.safeParse(frequency).success || !Number.isInteger(pence)) return bad;
  return run("Changed. Your next visit stays where it is and the new pattern starts after it.", (db) => db.rpc("change_subscription_frequency", { p_sub: sub, p_frequency: frequency, p_expected_price: pence }));
}
export async function moveVisit(job: string, date: string): Promise<ActionResult> {
  if (!uuidSchema.safeParse(job).success || !isISODate(date)) return { ok: false, message: "Choose a date." };
  return run("Moved. We've told your partner.", (db) => db.rpc("reschedule_visit", { p_job: job, p_date: date, p_reason: "" }));
}
export async function skipVisit(job: string): Promise<ActionResult> {
  if (!uuidSchema.safeParse(job).success) return bad;
  return run("Skipped. You won't be charged for this visit.", (db) => db.rpc("skip_job", { p_job: job, p_reason: "Skipped in account" }));
}
export async function cancelBooking(request: string, reason: string): Promise<ActionResult> {
  if (!uuidSchema.safeParse(request).success) return bad;
  return run("Cancelled. If you've paid by card, your refund is on its way back to that card.", (db) => db.rpc("cancel_booking", { p_request: request, p_reason: reason.slice(0, 300) }));
}
export async function sendMessage(_: ActionResult, form: FormData): Promise<ActionResult> {
  const d = z.object({ request: uuidSchema, body: text(2000, 1) }).safeParse(Object.fromEntries(form));
  if (!d.success) return { ok: false, message: "Write a message first." };
  return run("Sent.", (db) => db.rpc("send_booking_message", { p_request: d.data.request, p_body: d.data.body }));
}
export async function leaveReview(_: ActionResult, form: FormData): Promise<ActionResult> {
  const d = z.object({ job: uuidSchema, rating: z.coerce.number().int().min(1).max(5), comment: text(1000) }).safeParse(Object.fromEntries(form));
  if (!d.success) return { ok: false, message: "Choose a rating from 1 to 5." };
  return run("Thanks for your review.", (db) => db.rpc("leave_review", { p_job: d.data.job, p_rating: d.data.rating, p_comment: d.data.comment }));
}

const KINDS = ["quality", "no_show", "damage", "payment", "cancellation", "access", "other"] as const;
export async function reportProblem(_: ActionResult, form: FormData): Promise<ActionResult> {
  await requireUser();
  const o = Object.fromEntries(form);
  const d = z.object({ kind: z.enum(KINDS), body: text(4000, 10), request: uuidSchema.optional(), job: uuidSchema.optional() }).safeParse({ ...o, request: o.request || undefined, job: o.job || undefined });
  if (!d.success) return { ok: false, message: "Tell us what happened in a sentence or two." };
  const { data, error } = await (await createClient()).rpc("open_ticket", { p_request: d.data.request as string, p_job: d.data.job as string, p_kind: d.data.kind, p_body: d.data.body });
  if (error || !data) return { ok: false, message: bookingError(error?.message ?? "") };
  revalidatePath("/account", "layout");
  redirect(`/account/help/${data.id}?new=1`);
}
export async function replyTicket(_: ActionResult, form: FormData): Promise<ActionResult> {
  const d = z.object({ ticket: uuidSchema, body: text(4000, 1) }).safeParse(Object.fromEntries(form));
  if (!d.success) return { ok: false, message: "Write a message first." };
  return run("Sent. We'll reply here and by email.", (db) => db.rpc("reply_ticket", { p_ticket: d.data.ticket, p_body: d.data.body }));
}

export async function saveProperty(_: ActionResult, form: FormData): Promise<ActionResult> {
  await requireUser();
  const o = Object.fromEntries(form);
  const d = z.object({
    id: uuidSchema.optional(), postcode: text(10, 5), address_line1: text(200, 3), address_line2: text(200), town: text(100, 2), label: text(60),
    property_type: z.enum(["", "detached", "semi_detached", "terraced", "flat", "bungalow", "other"]), bedrooms: z.union([z.literal(""), z.coerce.number().int().min(0).max(20)]),
    notes: text(1000), instructions: text(1000), gate_code: text(40), hazards: text(500),
  }).safeParse({ ...o, id: o.id || undefined });
  if (!d.success) return { ok: false, message: "Enter the address and town, and check nothing is too long." };
  const place = await locate(d.data.postcode);
  if (!place.ok) return { ok: false, message: place.reason === "invalid" ? "Enter a full UK postcode, like DH1 4EL." : "We can't find that postcode." };
  const { id, ...p } = d.data;
  const { error } = await (await createClient()).rpc("save_property", { p_id: (id ?? null) as string, p: { ...p, bedrooms: String(p.bedrooms), postcode: place.postcode, lat: place.lat, lng: place.lng } });
  if (error) return { ok: false, message: bookingError(error.message) };
  revalidatePath("/account", "layout");
  redirect("/account/properties?saved=1");
}
export async function removeProperty(id: string): Promise<ActionResult> {
  if (!uuidSchema.safeParse(id).success) return bad;
  return run("Removed.", (db) => db.rpc("remove_property", { p_id: id }));
}

/**
 * The step after a partner accepts. Hands over to Stripe or GoCardless; the booking is only
 * confirmed by their signed webhook, never by the customer coming back to this site.
 */
export async function startPayment(_: ActionResult, form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const id = uuidSchema.safeParse(form.get("request"));
  if (!id.success) return bad;
  const db = await createClient(), admin = createAdminClient(), page = `/account/bookings/${id.data}`;
  const [{ data: r }, { data: cust }, { data: prof }] = await Promise.all([
    db.from("booking_requests").select("id,pay_by,service_products(name),service_orders(id,status,price_pence,stripe_checkout_session_id),subscriptions(id,status)").eq("id", id.data).eq("customer_id", user.id).maybeSingle(),
    admin.from("customer_profiles").select("stripe_customer_id,gocardless_customer_id").eq("user_id", user.id).maybeSingle(),
    db.from("profiles").select("full_name").eq("id", user.id).single(),
  ]);
  if (!r) return { ok: false, message: "We couldn't find that booking." };
  const one = <T,>(v: unknown) => (Array.isArray(v) ? v[0] : v) as T | undefined;
  const order = one<{ id: string; status: string; price_pence: number; stripe_checkout_session_id: string | null }>(r.service_orders), plan = one<{ id: string; status: string }>(r.subscriptions);
  const name = (r.service_products as unknown as { name: string }).name;
  let url: string;
  try {
    if (order?.status === "awaiting_payment") {
      if (r.pay_by && Date.parse(r.pay_by) < Date.now()) return { ok: false, message: "The time to pay has passed, so this slot has been released. Nothing was charged." };
      if (!isConfigured("stripe")) return { ok: false, message: "Card payments aren't available right now. Nothing has been charged." };
      const s = await createOneOffCheckout({ orderId: order.id, productName: name, pricePence: Number(order.price_pence), email: user.email, stripeCustomerId: cust?.stripe_customer_id ?? null, returnPath: page, previousSessionId: order.stripe_checkout_session_id, payBy: r.pay_by });
      await admin.from("service_orders").update({ stripe_checkout_session_id: s.sessionId }).eq("id", order.id);
      url = s.url;
    } else if (plan?.status === "pending_mandate") {
      const { data: live } = await db.from("customer_mandates").select("id").eq("customer_id", user.id).eq("status", "active").limit(1);
      if (live?.length) return run("Confirmed on your existing Direct Debit.", (c) => c.rpc("use_existing_mandate", { p_sub: plan.id }));
      if (!isConfigured("gocardless")) return { ok: false, message: "Direct Debit isn't available right now. Nothing has been charged." };
      const s = await startMandateSetup({ subscriptionId: plan.id, email: user.email ?? "", fullName: prof?.full_name ?? "", gcCustomerId: cust?.gocardless_customer_id ?? null, returnPath: `${page}?dd=1`, exitPath: page });
      await admin.from("subscriptions").update({ gocardless_billing_request_id: s.billingRequestId }).eq("id", plan.id);
      url = s.authorisationUrl;
    } else return { ok: false, message: `Nothing to pay${order ? ` (${formatPence(Number(order.price_pence))} already dealt with)` : ""}.` };
  } catch (e) {
    console.error("payment hand-over failed", e);
    return { ok: false, message: "We couldn't open the payment page. Nothing has been charged. Please try again." };
  }
  redirect(url);
}
