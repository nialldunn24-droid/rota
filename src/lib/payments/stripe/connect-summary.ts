/** Maps a Stripe account object to the fields we store (no server-only deps, so it is testable). */
export function summariseAccount(a: { details_submitted?: boolean; charges_enabled?: boolean; payouts_enabled?: boolean;
  capabilities?: { transfers?: string } | null; requirements?: { currently_due?: string[] | null } | null;
  external_accounts?: { data?: Array<{ last4?: string }> } | null }) {
  return {
    details_submitted: Boolean(a.details_submitted),
    charges_enabled: Boolean(a.charges_enabled),
    payouts_enabled: Boolean(a.payouts_enabled),
    transfers_capability: a.capabilities?.transfers ?? null,
    requirements_due: a.requirements?.currently_due ?? [],
    bank_last4: a.external_accounts?.data?.[0]?.last4 ?? null,
  };
}
