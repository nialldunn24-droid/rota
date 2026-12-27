import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { startMandateSetup } from "@/lib/payments/gocardless/billing";
import { isConfigured } from "@/lib/env";
import type { FunnelState } from "./funnel-state";
import { MARKETING_CONSENT_WORDING } from "@/lib/domain/consent";

export type AvailabilityRow = {
  postcode: string | null; sector: string | null; area_id: string | null; area_name: string | null; available: boolean;
  reason: string | null; first_date: string | null; route_template_id: string | null; waitlist_count: number;
};

export async function checkAvailability(postcode: string): Promise<AvailabilityRow> {
  const db = createAdminClient();
  const { data, error } = await db.rpc("check_availability", { p_postcode: postcode });
  if (error) throw new Error(error.message);
  return (data as unknown as AvailabilityRow[])[0]!;
}

export async function priceTable(sector: string): Promise<Map<number, number>> {
  const db = createAdminClient();
  const { data, error } = await db.rpc("price_table", { p_sector: sector });
  if (error) throw new Error(error.message);
  return new Map((data as unknown as { bins: number; monthly_price_pence: number }[]).map((r) => [Number(r.bins), Number(r.monthly_price_pence)]));
}

export class BookingError extends Error {
  constructor(message: string, public readonly code: string) { super(message); }
}

/**
 * Finds or creates the customer's account from the email given at checkout.
 * An existing account's details are never overwritten by an anonymous
 * checkout; we only fill in blanks.
 */
async function findOrCreateCustomer(email: string, fullName: string, mobile: string, marketingConsent: boolean, signedInUserId: string | null): Promise<string> {
  const db = createAdminClient();
  const { data: existing } = await db.from("profiles").select("id,full_name,phone").eq("email", email).is("deleted_at", null).maybeSingle();
  // Never attach a booking to an existing account unless its owner is signed in.
  if (existing && existing.id !== signedInUserId) {
    throw new BookingError("You already have a Rota account with this email. Log in to add this home.", "login_required");
  }
  if (!existing && signedInUserId) {
    throw new BookingError("Use the email address of the account you're logged in with.", "email_mismatch");
  }
  let id = existing?.id;
  if (!id) {
    const { data, error } = await db.auth.admin.createUser({ email, email_confirm: false, user_metadata: { full_name: fullName } });
    if (error || !data.user) throw new BookingError("We couldn't create your account. Please try again.", "account_failed");
    id = data.user.id;
  }
  await db.from("profiles").update({
    full_name: existing?.full_name || fullName,
    phone: existing?.phone || mobile,
  }).eq("id", id);
  if (marketingConsent) {
    await db.rpc("set_marketing_consent", {
      p_profile: id, p_email: true, p_sms: true, p_source: "booking_checkbox", p_wording: MARKETING_CONSENT_WORDING,
    });
  }
  return id;
}

/**
 * Creates the pending subscription and starts the Direct Debit mandate flow.
 * The subscription stays `pending_mandate` until GoCardless confirms the
 * mandate by verified webhook; nothing is activated by reaching a page.
 */
export async function startCheckout(state: FunnelState, signedInUserId: string | null): Promise<{ subscriptionId: string; redirectUrl: string }> {
  if (!state.address || !state.bins || !state.details) throw new BookingError("Some booking details are missing.", "incomplete");
  if (!isConfigured("gocardless")) {
    throw new BookingError("Direct Debit isn't available right now. Please try again shortly.", "gocardless_not_configured");
  }
  const db = createAdminClient();
  const d = state.details;
  const customerId = await findOrCreateCustomer(d.email, d.fullName, d.mobile, d.marketingConsent, signedInUserId);

  let subscriptionId = state.subscriptionId;
  if (subscriptionId) {
    const { data: s } = await db.from("subscriptions").select("id,status,customer_id").eq("id", subscriptionId).maybeSingle();
    if (!s || s.customer_id !== customerId || s.status !== "pending_mandate") subscriptionId = undefined;
  }
  if (!subscriptionId) {
    const { data, error } = await db.rpc("create_pending_subscription", {
      p_customer: customerId, p_postcode: state.postcode, p_address_line1: state.address.line1, p_address_line2: state.address.line2,
      p_town: state.address.town, p_uprn: state.address.uprn, p_lat: state.address.lat, p_lng: state.address.lng,
      p_address_source: state.address.source, p_bins: state.bins, p_access_notes: d.accessNotes,
      p_collection_weekday: state.collectionDay ?? null, p_collection_source: state.collectionSource ?? "unknown",
    });
    if (error) {
      if (error.message.includes("subscriptions_one_live_per_service") || error.message.includes("properties_uprn_active")) {
        throw new BookingError("This address already has a Rota subscription. Log in to manage it.", "duplicate");
      }
      if (error.message.startsWith("not_available")) throw new BookingError("Sorry, that slot has just filled up. Please check your postcode again.", "unavailable");
      throw new BookingError("We couldn't save your booking. Please try again.", "db_error");
    }
    subscriptionId = (data as unknown as { subscription_id: string }[])[0]!.subscription_id;
  }

  const { data: cust } = await db.from("customer_profiles").select("gocardless_customer_id").eq("user_id", customerId).single();
  const flow = await startMandateSetup({ subscriptionId, email: d.email, fullName: d.fullName, gcCustomerId: cust?.gocardless_customer_id ?? null });
  await db.from("subscriptions").update({ gocardless_billing_request_id: flow.billingRequestId }).eq("id", subscriptionId);
  return { subscriptionId, redirectUrl: flow.authorisationUrl };
}

export async function joinWaitlist(email: string, postcode: string, sector: string, wantsToOperate: boolean, productId: string | null = null) {
  const db = createAdminClient();
  const { error } = await db.from("waitlist_entries").upsert(
    { email, postcode, sector, district: postcode.split(" ")[0]!, wants_to_operate: wantsToOperate, product_id: productId },
    { onConflict: "email,postcode,product_id" });
  if (error) throw new Error(error.message);
}
