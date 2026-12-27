import { createHmac } from "node:crypto";

export const E2E_STRIPE_WEBHOOK_SECRET = "whsec_e2e_local_only";

/** Posts a "checkout paid" event signed the way Stripe signs it. This stands in for Stripe: no card is charged. */
export async function stripePaid(order: string, amount: number, id: string, secret = E2E_STRIPE_WEBHOOK_SECRET) {
  const t = Math.floor(Date.now() / 1000);
  const body = JSON.stringify({
    id: `evt_${id}`, object: "event", type: "checkout.session.completed", created: t,
    data: { object: { id: `cs_${id}`, object: "checkout.session", payment_status: "paid", payment_intent: `pi_${id}`, amount_total: amount, customer: null, metadata: { service_order_id: order } } },
  });
  const sig = createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
  return fetch("http://localhost:3000/api/webhooks/stripe", { method: "POST", headers: { "stripe-signature": `t=${t},v1=${sig}` }, body });
}
