import "server-only";
import { gc } from "./client";
import type { GoCardlessApi, GcBillingRequest, GcPayment, GcRefund } from "./api";

/** Real GoCardless API implementation. */
export const liveGoCardlessApi: GoCardlessApi = {
  async getPayment(id) {
    const p = await gc().payments.find(id);
    return {
      id: p.id!, amount: Number(p.amount), currency: p.currency ?? "GBP", status: String(p.status),
      charge_date: p.charge_date ?? null, description: p.description ?? null,
      metadata: (p.metadata ?? {}) as Record<string, string>,
      links: { mandate: p.links?.mandate, subscription: p.links?.subscription, customer: undefined },
    } satisfies GcPayment;
  },
  async getBillingRequest(id) {
    const br = await gc().billingRequests.find(id);
    return {
      id: br.id!, status: String(br.status), metadata: (br.metadata ?? {}) as Record<string, string>,
      links: { customer: br.links?.customer, mandate_request_mandate: br.links?.mandate_request_mandate },
      mandate_request: br.mandate_request ? { links: { mandate: br.mandate_request.links?.mandate } } : null,
    } satisfies GcBillingRequest;
  },
  async createSubscription(input, key) {
    const s = await gc().subscriptions.create({
      amount: input.amountPence, currency: "GBP", interval_unit: "monthly" as never,
      day_of_month: input.dayOfMonth, name: input.name, metadata: input.metadata,
      links: { mandate: input.mandateId },
    }, key);
    return { id: s.id! };
  },
  async updateSubscriptionAmount(id, amount) {
    await gc().subscriptions.update(id, { amount });
  },
  async cancelSubscription(id) {
    await gc().subscriptions.cancel(id);
  },
  async pauseSubscription(id) {
    await gc().subscriptions.pause(id, {} as never);
  },
  async resumeSubscription(id) {
    await gc().subscriptions.resume(id, {} as never);
  },
  async retryPayment(id) {
    await gc().payments.retry(id, {} as never);
  },
  async createPayment(input, key) {
    const p = await gc().payments.create({
      amount: input.amountPence, currency: "GBP" as never, description: input.description,
      metadata: input.metadata, links: { mandate: input.mandateId },
    }, key);
    return { id: p.id!, chargeDate: p.charge_date ?? null };
  },
  async createRefund(input, key) {
    const r = await gc().refunds.create({
      amount: String(input.amountPence), total_amount_confirmation: String(input.totalRefundedPence),
      metadata: input.metadata, links: { payment: input.paymentId },
    } as never, key);
    return { id: r.id! };
  },
  async getRefund(id) {
    const r = await gc().refunds.find(id);
    return { id: r.id!, amount: Number(r.amount), metadata: (r.metadata ?? {}) as Record<string, string>, links: { payment: r.links?.payment } } satisfies GcRefund;
  },
};
