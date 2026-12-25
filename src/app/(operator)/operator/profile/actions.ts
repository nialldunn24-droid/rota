"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { assertRole } from "@/lib/auth/session";
import { isISODate, ukToday } from "@/lib/domain/dates";
import { isConfigured } from "@/lib/env";
import { createConnectedAccount, createDashboardLink, createOnboardingLink } from "@/lib/payments/stripe/connect";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/** Starts or resumes Stripe Express onboarding for the signed-in operator. */
export async function startPayoutOnboarding() {
  const user = await assertRole("operator");
  if (!isConfigured("stripeConnect")) redirect("/operator/profile?stripe=not_configured");
  const db = await createClient();
  const { data: existing } = await db.from("operator_payout_accounts").select("stripe_account_id").eq("operator_id", user.id).maybeSingle();
  let accountId = existing?.stripe_account_id;
  if (!accountId) {
    accountId = await createConnectedAccount(user.id, user.email);
    // Written with the service role: operators can read but never write payout accounts.
    const { error } = await createAdminClient().from("operator_payout_accounts")
      .upsert({ operator_id: user.id, stripe_account_id: accountId }, { onConflict: "operator_id", ignoreDuplicates: true });
    if (error) throw new Error("Couldn't save your payout account. Try again.");
  }
  redirect(await createOnboardingLink(accountId));
}

export async function openPayoutDashboard() {
  const user = await assertRole("operator");
  if (!isConfigured("stripeConnect")) redirect("/operator/profile?stripe=not_configured");
  const db = await createClient();
  const { data } = await db.from("operator_payout_accounts").select("stripe_account_id,details_submitted").eq("operator_id", user.id).maybeSingle();
  if (!data?.details_submitted) redirect("/operator/profile");
  redirect(await createDashboardLink(data.stripe_account_id));
}

export async function addDayOff(form: FormData) {
  const user = await assertRole("operator");
  const date = String(form.get("date") ?? "");
  const reason = String(form.get("reason") ?? "").slice(0, 120) || null;
  if (!isISODate(date) || date <= ukToday()) redirect("/operator/profile?dayoff=invalid#days-off");
  const db = await createClient();
  const { error } = await db.from("operator_availability").insert({ operator_id: user.id, date, is_available: false, reason });
  revalidatePath("/operator/profile");
  redirect(`/operator/profile?dayoff=${error ? "taken" : "added"}#days-off`);
}

export async function removeDayOff(id: string) {
  await assertRole("operator");
  const db = await createClient();
  await db.from("operator_availability").delete().eq("id", id);
  revalidatePath("/operator/profile");
}
