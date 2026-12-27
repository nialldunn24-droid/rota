/**
 * The slice of the GoCardless API the event processor depends on. Injected so
 * processing can be tested without network access.
 */
export interface GcPayment {
  id: string;
  amount: number;              // pence
  currency: string;
  status: string;
  charge_date: string | null;
  description?: string | null;
  metadata?: Record<string, string>;
  links: { mandate?: string; subscription?: string; customer?: string };
}
export interface GcBillingRequest {
  id: string;
  status: string;
  metadata?: Record<string, string>;
  links: { customer?: string; mandate_request_mandate?: string };
  mandate_request?: { links?: { mandate?: string } } | null;
}
export interface GoCardlessApi {
  getPayment(id: string): Promise<GcPayment>;
  getBillingRequest(id: string): Promise<GcBillingRequest>;
  createSubscription(input: { amountPence: number; mandateId: string; dayOfMonth: number; name: string; metadata: Record<string, string> }, idempotencyKey: string): Promise<{ id: string }>;
  updateSubscriptionAmount(gcSubscriptionId: string, amountPence: number): Promise<void>;
  cancelSubscription(gcSubscriptionId: string): Promise<void>;
  pauseSubscription(gcSubscriptionId: string): Promise<void>;
  resumeSubscription(gcSubscriptionId: string): Promise<void>;
  /** Asks the bank again for a failed payment. The outcome arrives by webhook. */
  retryPayment(paymentId: string): Promise<void>;
  createPayment(input: { amountPence: number; mandateId: string; description: string; metadata: Record<string, string> }, idempotencyKey: string): Promise<{ id: string; chargeDate: string | null }>;
  /** totalRefundedPence is GoCardless's total_amount_confirmation: every refund on the payment including this one. */
  createRefund(input: { paymentId: string; amountPence: number; totalRefundedPence: number; metadata: Record<string, string> }, idempotencyKey: string): Promise<{ id: string }>;
  getRefund(id: string): Promise<GcRefund>;
}
export interface GcRefund { id: string; amount: number; metadata?: Record<string, string>; links: { payment?: string } }
