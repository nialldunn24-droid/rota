import "server-only";
import { gc } from "./client";
import { env } from "@/lib/env";

/**
 * Starts GoCardless's hosted Direct Debit authorisation (Billing Request Flow)
 * for a pending subscription. Bank details are entered on GoCardless's
 * page; we never see them. The subscription is only activated when GoCardless
 * tells us, by verified webhook, that the mandate has been set up.
 */
export async function startMandateSetup(input: {
  subscriptionId: string; email: string; fullName: string; gcCustomerId: string | null; returnPath?: string; exitPath?: string;
}): Promise<{ billingRequestId: string; authorisationUrl: string }> {
  const appUrl = env().NEXT_PUBLIC_APP_URL;
  const [given, ...rest] = input.fullName.trim().split(/\s+/);
  const br = await gc().billingRequests.create({
    mandate_request: { scheme: "bacs", currency: "GBP" } as never,
    metadata: { subscription_id: input.subscriptionId },
    ...(input.gcCustomerId ? { links: { customer: input.gcCustomerId } } : {}),
  }, `br-${input.subscriptionId}`);
  const flow = await gc().billingRequestFlows.create({
    redirect_uri: `${appUrl}${input.returnPath ?? `/book/confirmation?subscription=${input.subscriptionId}`}`,
    exit_uri: `${appUrl}${input.exitPath ?? "/book/checkout?cancelled=1"}`,
    links: { billing_request: br.id! },
    prefilled_customer: { given_name: given ?? "", family_name: rest.join(" "), email: input.email } as never,
    lock_customer_details: false,
    show_redirect_buttons: true,
  } as never);
  return { billingRequestId: br.id!, authorisationUrl: flow.authorisation_url! };
}
