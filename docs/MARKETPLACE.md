# From bin cleaning to a household services marketplace

The audit that preceded this work, the design that came out of it, and where it stands.

## 1. Audit of the original app

**Stack.** Next.js 16, React 19, TypeScript, Tailwind 4, Supabase (Postgres with forced row-level security, Auth, Storage), GoCardless, Stripe Checkout and Connect, Twilio, Vercel. All of it is kept, and no runtime dependency was added.

| Area | What was there | Decision |
|---|---|---|
| Bin booking, Direct Debit, monthly billing | Working, with verified webhooks | Kept. Bin rounds still use it |
| Ledger, earnings, payouts, refunds | Working double-entry ledger, one earning per job | Reused for every service |
| Partner phone app | Working, with offline photo completion | Extended with requests, services, coverage and documents |
| Admin | Working for rounds, finance, rescheduling and campaigns | Extended. The Coverage page was linked but missing from the repository, so it was built |
| Sign-in | Email links only | Passwords, registration and reset added |
| Design | Strong brand and components | Kept and extended |

**What stopped it supporting more services**

- Work reached partners only through fixed postcode rounds, and customers couldn't request anything else.
- One subscription assumed a number of bins and a monthly price.
- Services were a fixed list with no categories, questions or requirements.
- Commission was a single number for the whole platform.
- Every partner needed the same checks.

**Function access.** Postgres lets everyone run new functions by default, and the original migrations never switched that off. On a plain Postgres install, signed-in users could therefore call some internal functions directly. The live Supabase database was checked before the upgrade and wasn't exposed: only two harmless helpers were open. The marketplace migrations add many new functions, so `20261227000800` closes them all explicitly, and tests now fail if that reopens.

## 2. How it works now

```
postcode -> services_for_postcode -> quote_service -> booking_requests
  -> booking_offers (first to accept | one at a time | staff assign)
  -> partner accepts: price, commission and partner details are fixed
  -> one-off: service_orders -> paid by card, or on an existing Direct Debit
  -> regular: subscriptions -> Direct Debit confirmed -> visits generated
  -> jobs -> completion -> charge -> operator_earnings -> ledger -> weekly payout
```

Bins use the original round where one exists, and partner matching elsewhere.

The database, not the app, prevents the serious mistakes: two partners accepting one request, two visits for one plan on one day, a payment recorded twice, or two earnings for one job.

## 3. Status

"Tested" means covered by automated tests against a real database, and for the main journeys through a real browser.

| Phase 1 | Status |
|---|---|
| Categories and services editable without code | Built, tested |
| Postcode-led discovery, waitlist and demand counts | Built, tested |
| Accounts, several homes, several services | Built, tested |
| One-off and regular booking with questions and photos | Built, tested |
| Partner application, approval and per-service checks | Built, tested |
| Accept, decline, complete, earnings | Built, tested |
| Commission by default, service, partner or both | Built, tested |
| Admin for bookings, cases, partners, coverage and reviews | Built. Main paths tested |

| Phase 2, foundations already in place | Status |
|---|---|
| Card payments, Direct Debit, payouts, refunds | Code built. **Never run against live or sandbox providers here.** Needs credentials |
| Email and SMS | Messages are queued. **Nothing is sent without provider credentials** |
| Reviews, cases, pay held during a dispute | Built, tested |
| Retry a failed Direct Debit | Button built. Needs GoCardless to test |

**Not built**

- Custom quotes for unusual jobs.
- Automatic late-cancellation or no-show fees.
- Changing bank details without contacting support.
- Bundles, referrals and promo codes. The database allows several plans per customer, which bundles would need.
- Automatic checks with insurers, Companies House or the DBS.
- Automatic deletion of old data.

**Placeholders to replace before launch:** the support phone number and email, the starting prices for services ROTA prices, and all legal text, which is unreviewed.
