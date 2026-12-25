import "server-only";
import { stripe } from "./client";
import { env } from "@/lib/env";

/** Creates (once) an Express connected account for an operator in the UK. */
export async function createConnectedAccount(operatorId: string, email: string | null): Promise<string> {
  const acct = await stripe().accounts.create({
    type: "express",
    country: "GB",
    email: email ?? undefined,
    business_type: "individual",
    capabilities: { transfers: { requested: true } },
    metadata: { operator_id: operatorId },
    settings: { payouts: { schedule: { interval: "weekly", weekly_anchor: "friday" } } },
  }, { idempotencyKey: `connect-account-${operatorId}` });
  return acct.id;
}

export async function createOnboardingLink(accountId: string): Promise<string> {
  const appUrl = env().NEXT_PUBLIC_APP_URL;
  const link = await stripe().accountLinks.create({
    account: accountId,
    type: "account_onboarding",
    refresh_url: `${appUrl}/operator/profile?stripe=refresh`,
    return_url: `${appUrl}/operator/profile?stripe=return`,
  });
  return link.url;
}

export async function createDashboardLink(accountId: string): Promise<string> {
  return (await stripe().accounts.createLoginLink(accountId)).url;
}

export { summariseAccount } from "./connect-summary";
