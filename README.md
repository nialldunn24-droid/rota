# Rota

Rota is a UK marketplace for exterior home services. The first service is recurring wheelie bin cleaning every 28 days, paid monthly by Direct Debit. Customers also approve one-off services such as gutter clearing in one tap. Local operators do the work from a mobile app and are paid weekly, keeping 75% of each job.

The app has four surfaces:

| Surface | Paths | Who uses it |
|---|---|---|
| Marketing site and booking funnel | `/`, `/how-it-works`, `/pricing`, `/services`, `/areas`, `/faq`, `/contact`, `/book/*` | The public |
| Customer portal | `/account/*` | Customers |
| Operator app (installable PWA) | `/operator/*` | Operators |
| Operations console | `/admin/*` | Admin and finance staff |

## Stack

- **App:** Next.js 16 (App Router, server actions and `proxy.ts`), React, TypeScript and Tailwind. The UI follows the approved Rota design package in `design/`.
- **Data:** Supabase (Postgres, Auth, Storage). Row-level security is on for every table. All money logic lives in Postgres functions.
- **Payments:**
  - GoCardless for Direct Debit mandates, monthly subscriptions and one-off charges against the mandate.
  - Stripe Checkout for card one-offs.
  - Stripe Connect (Express) for operator payouts.
- **Messaging:** Twilio for SMS and WhatsApp, plus a Resend-compatible email API.
- **Location and routing:** Postcodes.io for postcode checks and Google Routes for route estimates. Routing falls back to a straight-line estimate when there is no key.
- **Tests:** Vitest for unit and database integration tests, Playwright for end-to-end tests.
- **Hosting:** Vercel, using Vercel Cron.

## How the important parts work

**Money**
- Amounts are integer pence everywhere.
- Prices come from `pricing_rules`, resolved per postcode sector by `price_table()`. Nothing is hard-coded in the UI.
- Every movement is written to a double-entry ledger, `ledger_entries`. A deferred trigger refuses any posting that does not balance.
- Payments, earnings, transfers and refunds are append-only and guarded by triggers.
- Each job creates at most one operator earning (unique index).

**Roles**
- Roles come only from the `user_roles` table and are checked on the server: in `requireRole` or `assertRole`, and again inside each `SECURITY DEFINER` function through `auth.uid()`.
- Roles are never taken from client-supplied data or JWT metadata.

**Webhooks**
- `/api/webhooks/gocardless` checks an HMAC signature and returns 498 when it is wrong.
- `/api/webhooks/stripe` and `/api/webhooks/stripe-connect` verify the Stripe signature with the SDK.
- `/api/webhooks/twilio` verifies the Twilio signature.
- Each verified event is stored once in `webhook_events` and processed once. Every handler is idempotent, so redelivered or out-of-order events cannot double-count money.

**Background work**
- Messages, Direct Debit changes and one-off charges are queued in `background_tasks` with dedupe keys. `/api/cron/tasks` runs them with exponential backoff.
- `/api/cron/daily` keeps the 28-day schedule booked ahead, queues day-before reminders, releases earnings once payment has cleared, and moves campaigns through their statuses.
- `/api/cron/payouts` makes the weekly Stripe Connect transfers.
- All cron routes need `Authorization: Bearer $CRON_SECRET`.

**Messages**
- Transactional and marketing messages are separate categories.
- Marketing goes only to customers with recorded consent. Consent is checked again at send time.
- Every marketing message carries an unsubscribe link, plus RFC 8058 one-click headers for email.
- Inbound SMS `STOP` and `START` keep consent records in line with Twilio's carrier-level opt-out.

**Proof photos**
- Photos are stored in a private bucket and are only shown through short-lived signed URLs.
- Operators upload with a signed upload URL, and only for jobs assigned to them.

**Offline operator app**
- A service worker caches the route and job pages.
- Completed jobs and their photos queue in IndexedDB and sync when the signal returns. Each completion has a submission id, so a retry never completes a job twice.

## Local setup

### Option A: Supabase CLI (Docker)

```bash
npm install
```

```bash
supabase start
```

```bash
supabase db reset
```

`supabase db reset` applies `supabase/migrations/*` and `supabase/seed.sql`. Then copy `.env.example` to `.env.local` and fill in the Supabase URL and keys that `supabase start` prints:

```bash
cp .env.example .env.local
```

```bash
npm run dev
```

### Option B: without Docker (how this repo was developed and tested)

`scripts/local-stack.mjs` runs a Supabase-compatible stack on a plain Postgres 16. It includes:
- the real Supabase Auth (GoTrue) binary;
- PostgREST;
- a storage test double;
- an SMTP sink that writes emails to `tmp/mail`.

It serves everything at `http://localhost:54321`, with the same `/auth/v1`, `/rest/v1` and `/storage/v1` paths as Supabase.

1. Start Postgres 16 on port 54322, with `postgres` as a trusted user.
2. Download the `auth` binary from github.com/supabase/auth/releases and `postgrest` from github.com/PostgREST/postgrest/releases.
3. Start the stack. `--reset` rebuilds `rota_dev` from the migrations and seed:

```bash
AUTH_BIN=/path/to/auth POSTGREST_BIN=/path/to/postgrest node scripts/local-stack.mjs --reset
```

4. The stack writes `tmp/local-stack.env`. Copy it to `.env.local`:

```bash
cp tmp/local-stack.env .env.local
```

5. Start the app:

```bash
npm run dev
```

Seeded sign-ins are passwordless. Request a link at `/login` and open it from the newest file in `tmp/mail`.

| Email | Role |
|---|---|
| `ops@rota.test` | Admin |
| `dan@rota.test` and `priya@rota.test` | Operators |
| `sarah@rota.test` and `arjun@rota.test` | Customers |

If you change the schema, regenerate the TypeScript types:

```bash
DATABASE_URL=postgres://postgres@localhost:54322/rota_dev node scripts/gen-types.mjs
```

## Tests

| Command | What it runs | Needs |
|---|---|---|
| `npm run typecheck` | `tsc --noEmit` | – |
| `npm run lint` | ESLint (Next.js core-web-vitals and TypeScript rules) | – |
| `npm run test:unit` | Pure logic: money split, pricing, schedule and skips, consent, PDF, reconciliation, webhook signatures, cron guard | – |
| `npm run test:db` | Integration and security tests against a fresh `rota_test` database, through PostgREST with real JWTs. Covers RLS isolation, payments and refunds, payouts, completion, rescheduling, campaigns and consent | Postgres on :54322 and `postgrest` on `PATH` |
| `npm run test:e2e` | 12 Playwright tests over the 8 key journeys (list below) | Local stack and `npm run build` |

The end-to-end journeys:
1. Booking funnel.
2. Waitlist.
3. Skipping a clean.
4. One-off approval, plus cross-customer receipt isolation.
5. Unsubscribe by link and one-click.
6. Operator photo completion, offline completion with sync, and cross-operator isolation.
7. Admin access control and bulk bank-holiday reschedule with undo.
8. Finance reconciliation and CSV export.

Run the end-to-end tests against the local stack. With `AUTH_BIN` set, the database is reset to the seed before the run:

```bash
npm run build
```

```bash
AUTH_BIN=/path/to/auth npm run test:e2e -- --trace off
```

If Playwright's own browser download is unavailable, set `PW_CHROMIUM_PATH` to a Chromium binary.

## Deployment

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). Compliance notes and open legal questions are in [docs/COMPLIANCE.md](docs/COMPLIANCE.md).

## Known limitations and decisions

- **GoCardless hosted pages.** The design shows bank details entered inside Rota. The app instead redirects to GoCardless's hosted Billing Request flow, so Rota never handles account numbers. A subscription activates only on the verified `billing_requests.fulfilled` webhook.
- **13 cleans, 12 payments.** A 28-day cadence gives 13 cleans a year, while Direct Debit collects 12 equal monthly payments. The monthly price is set to cover 13 cleans, and the portal says so. Skipped cleans are not refunded separately. Confirm this wording with legal review (see COMPLIANCE).
- **Updating payment details.** Customers cannot change their bank account in the portal. A new mandate means contacting support, and staff cancel and re-create the subscription. A self-serve flow would need a second GoCardless Billing Request.
- **GoCardless refunds** must be enabled on the GoCardless account. Until then the API returns an error and the Finance page shows it. Stripe refunds work as soon as Stripe is configured.
- **Maps.** The admin route view draws stops as an SVG plot from real coordinates. No map tiles are loaded, which avoids a further third-party data processor and API key.
- **Campaign analytics.** Opens are not tracked, because tracking pixels need consent under PECR. Clicks count the first tap on each recipient's offer link. Some mail security scanners prefetch links, which can inflate clicks.
- **Content left out deliberately.** Testimonials and customer photos from the design were omitted rather than invented. FAQ statements about insurance, water use and waste disposal must be checked against real operations before launch.
- **Placeholders.** The support phone number `0191 496 0123` is an Ofcom drama-reserved number. Set the real one in Admin, Settings.
- **Postcode data.** Bulk import of postcode sectors is not built. Add areas in Admin, Coverage. The funnel checks each postcode exists with Postcodes.io and rejects unknown ones. If Postcodes.io is unreachable it falls back to the format check, so bookings are not blocked; availability is always decided by the database. Postcodes.io gives no street addresses. Without `ADDRESS_PROVIDER_API_KEY`, customers type their address and the stop is placed at the postcode centroid.
- **Concurrent webhook deliveries.** Two simultaneous deliveries of the same event can both run the handler. Every handler is idempotent at the database level, through unique provider ids and `record_payment` and `record_refund` checks, so this cannot double-count money.
