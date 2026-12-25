"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isConfigured } from "@/lib/env";
import { createOneOffCheckout } from "@/lib/payments/stripe/checkout";
import { MARKETING_CONSENT_WORDING } from "@/lib/domain/consent";
import { binsSchema, ukMobileSchema, uuidSchema } from "@/lib/validation/schemas";

export type ActionResult = { ok: boolean; message?: string };

/** Turns database rule violations into plain-English messages. */
function friendly(message: string): string {
  if (message.startsWith("skip_cutoff_passed")) return message.replace(/^skip_cutoff_passed:\s*/, "").replace(/^./, (c) => c.toUpperCase()) + ".";
  if (message.startsWith("skip_limit_reached")) return "You've used all your skips for the last 12 months.";
  if (message.startsWith("skip_not_allowed")) return "This clean can't be skipped.";
  if (/not found/.test(message)) return "We couldn't find that. Please refresh and try again.";
  if (/order cannot be cancelled|cutoff/i.test(message)) return "It's too close to the visit to cancel online. Please contact us.";
  if (/explicit approval/.test(message)) return "Please confirm you approve the price.";
  return "Something went wrong. Please try again.";
}

async function rpc(fn: string, args: Record<string, unknown>): Promise<ActionResult> {
  await requireUser();
  const db = await createClient();
  const { error } = await db.rpc(fn as "skip_job", args as never);
  if (error) return { ok: false, message: friendly(error.message) };
  revalidatePath("/account", "layout");
  return { ok: true };
}

export async function skipClean(jobId: string): Promise<ActionResult> {
  if (!uuidSchema.safeParse(jobId).success) return { ok: false, message: "Invalid clean." };
  const r = await rpc("skip_job", { p_job: jobId, p_reason: "Skipped in account" });
  return r.ok ? { ok: true, message: "Clean skipped. Your monthly price stays the same, and the clean after this one goes ahead as normal." } : r;
}

export async function changeBins(subscriptionId: string, bins: number): Promise<ActionResult> {
  if (!uuidSchema.safeParse(subscriptionId).success || !binsSchema.safeParse(bins).success) return { ok: false, message: "Choose between 1 and 10 bins." };
  const r = await rpc("change_bin_count", { p_sub: subscriptionId, p_bins: bins });
  return r.ok ? { ok: true, message: "Plan updated. Your Direct Debit changes from your next payment, and we'll email you the new amount." } : r;
}

export async function cancelPlan(subscriptionId: string, reason: string): Promise<ActionResult> {
  if (!uuidSchema.safeParse(subscriptionId).success) return { ok: false, message: "Invalid plan." };
  const r = await rpc("cancel_subscription", { p_sub: subscriptionId, p_reason: reason.slice(0, 300) || "Cancelled in account" });
  return r.ok ? { ok: true, message: "Your plan is cancelled. No more cleans or payments will be taken." } : r;
}

const accessSchema = z.object({
  propertyId: z.string().uuid(),
  instructions: z.string().trim().max(1000),
  gateCode: z.string().trim().max(40),
  hazards: z.string().trim().max(500),
});
export async function updateAccess(_: ActionResult, form: FormData): Promise<ActionResult> {
  await requireUser();
  const d = accessSchema.safeParse({ propertyId: form.get("propertyId"), instructions: form.get("instructions") ?? "", gateCode: form.get("gateCode") ?? "", hazards: form.get("hazards") ?? "" });
  if (!d.success) return { ok: false, message: "Please keep instructions under 1,000 characters." };
  const db = await createClient();
  const { data, error } = await db.from("property_access_instructions")
    .update({ instructions: d.data.instructions || null, gate_code: d.data.gateCode || null, hazards: d.data.hazards || null })
    .eq("property_id", d.data.propertyId).select("property_id");
  if (error || !data?.length) return { ok: false, message: "We couldn't save that. Please try again." };
  revalidatePath("/account", "layout");
  return { ok: true, message: "Saved. Your cleaner will see this before your next clean." };
}

export async function updateProfile(_: ActionResult, form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const name = z.string().trim().min(2).max(120).safeParse(form.get("fullName"));
  const phone = ukMobileSchema.safeParse(form.get("phone"));
  if (!name.success) return { ok: false, message: "Enter your full name." };
  if (!phone.success) return { ok: false, message: phone.error.issues[0]!.message };
  const db = await createClient();
  const { error } = await db.from("profiles").update({ full_name: name.data, phone: phone.data }).eq("id", user.id);
  if (error) return { ok: false, message: "We couldn't save your details." };
  revalidatePath("/account", "layout");
  return { ok: true, message: "Details saved." };
}

export async function updatePreferences(_: ActionResult, form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const db = await createClient();
  const on = (k: string) => form.get(k) === "on";
  const { error } = await db.from("notification_preferences")
    .update({ transactional_sms: on("transactional_sms"), transactional_email: on("transactional_email"), whatsapp_opt_in: on("whatsapp_opt_in") })
    .eq("profile_id", user.id);
  if (error) return { ok: false, message: "We couldn't save your preferences." };
  const { error: mErr } = await db.rpc("set_marketing_consent", {
    p_profile: user.id, p_email: on("marketing_email"), p_sms: on("marketing_sms"), p_source: "account_settings", p_wording: MARKETING_CONSENT_WORDING,
  });
  if (mErr) return { ok: false, message: "We couldn't save your marketing choices." };
  revalidatePath("/account/settings");
  return { ok: true, message: "Preferences saved." };
}

/**
 * Explicit approval of a one-off. With a Direct Debit mandate it is booked now
 * and charged after completion; otherwise the customer pays by card first and
 * it is booked only when Stripe's verified webhook confirms payment.
 */
export async function approveOneOff(form: FormData) {
  const user = await requireUser();
  const propertyId = uuidSchema.parse(form.get("propertyId"));
  const productId = uuidSchema.parse(form.get("productId"));
  const campaign = uuidSchema.safeParse(form.get("campaignId"));
  const approvalText = String(form.get("approvalText") ?? "");
  const db = await createClient();
  const { data: order, error } = await db.rpc("approve_service_order", {
    p_property: propertyId, p_product: productId, p_approval_text: approvalText, p_campaign: campaign.success ? campaign.data : null,
  });
  if (error || !order) redirect(`/account/services?error=${encodeURIComponent(friendly(error?.message ?? ""))}`);
  if (order.status !== "awaiting_payment") {
    revalidatePath("/account", "layout");
    redirect(`/account/services?approved=${order.id}`);
  }
  if (!isConfigured("stripe")) {
    // Never pretend: cancel the unpaid order and say why.
    await createAdminClient().from("service_orders").update({ status: "cancelled", cancelled_at: new Date().toISOString() }).eq("id", order.id).eq("status", "awaiting_payment");
    redirect(`/account/services?error=${encodeURIComponent("Card payments aren't available right now, so nothing was booked or charged.")}`);
  }
  const admin = createAdminClient();
  const [{ data: prod }, { data: cust }] = await Promise.all([
    admin.from("service_products").select("name").eq("id", productId).single(),
    admin.from("customer_profiles").select("stripe_customer_id").eq("user_id", user.id).maybeSingle(),
  ]);
  const session = await createOneOffCheckout({ orderId: order.id, productName: prod?.name ?? "One-off service", pricePence: Number(order.price_pence), email: user.email, stripeCustomerId: cust?.stripe_customer_id ?? null });
  await admin.from("service_orders").update({ stripe_checkout_session_id: session.sessionId }).eq("id", order.id);
  redirect(session.url);
}

export async function cancelOneOff(orderId: string): Promise<ActionResult> {
  if (!uuidSchema.safeParse(orderId).success) return { ok: false, message: "Invalid booking." };
  const r = await rpc("cancel_service_order", { p_order: orderId });
  return r.ok ? { ok: true, message: "Cancelled. You won't be charged." } : r;
}
