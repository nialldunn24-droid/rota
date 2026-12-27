import "server-only";
import { env, isConfigured } from "@/lib/env";
import { sendSms } from "@/lib/twilio/client";
import { sendEmail } from "@/lib/email/client";
import { liveGoCardlessApi } from "@/lib/payments/gocardless/live-api";
import { stripe } from "@/lib/payments/stripe/client";
import type { TaskDeps } from "./tasks";
import type { TransferApi } from "./payouts";

/** Production wiring of the injectable service dependencies. */
export function liveTaskDeps(): TaskDeps {
  return {
    messaging: {
      appUrl: env().NEXT_PUBLIC_APP_URL,
      sendSms: (to, body, o) => sendSms(to, body, { ...o, statusCallback: `${env().NEXT_PUBLIC_APP_URL}/api/webhooks/twilio` }),
      sendEmail,
      smsConfigured: isConfigured("twilio"),
      emailConfigured: isConfigured("email"),
    },
    gocardless: isConfigured("gocardless") ? liveGoCardlessApi : null,
    refundCard: isConfigured("stripe")
      ? async (i, key) => {
          const r = await stripe().refunds.create({ payment_intent: i.paymentIntent, amount: i.amountPence, metadata: i.metadata }, { idempotencyKey: key });
          return { id: r.id };
        }
      : null,
  };
}

export function liveTransferApi(): TransferApi {
  return {
    async createTransfer(i) {
      const t = await stripe().transfers.create({
        amount: i.amountPence, currency: "gbp", destination: i.destination, transfer_group: i.transferGroup, metadata: i.metadata,
      }, { idempotencyKey: i.idempotencyKey });
      return { id: t.id };
    },
  };
}
