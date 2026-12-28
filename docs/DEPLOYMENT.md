# Deploying Rota

Production runs on Vercel (the app and cron) with a hosted Supabase project (Postgres, Auth and Storage). Work through the steps in order. Use sandbox or test credentials until the whole flow has been checked end to end.

## 1. Supabase

1. Create a project in the London region (`eu-west-2`), so data stays in the UK.
2. Apply the migrations in filename order. These are plain SQL files, applied with the CLI or by any runner:

```bash
supabase link --project-ref <ref>
```

```bash
supabase db push
```

The migrations, in order:

| File | Contents |
|---|---|
| `20261221000100_schema.sql` | Tables, enums and constraints |
| `20261221000200_functions.sql` | Business logic: pricing, scheduling, completion, payments, ledger, payouts, refunds, rescheduling and the task queue |
| `20261221000300_rls.sql` | Grants and row-level security policies |
| `20261221000400_storage.sql` | Private buckets `proof-photos` and `operator-documents`, with their policies |
| `20261221000500_reference_data.sql` | Products, launch prices and message templates |
| `20261221000600_consent.sql` | Marketing consent, consent history and unsubscribe tokens |
| `20261221000700_support.sql` | Contact and support requests |
| `20261221000800_portal.sql` | Customer self-service: skips, bin changes, cancellation and one-off approval |
| `20261221000900_admin.sql` | Admin operations, all audited |
| `20261221001000_staff_views.sql` | Staff-only view of service areas |
| `20261221001100_daily_maintenance.sql` | The daily job |
| `20261221001200_sms_keywords.sql` | Inbound SMS STOP and START |
| `20261227000100_marketplace_enums.sql` | New enum values. Must be committed before the next file, so keep it separate |
| `20261227000200_catalogue.sql` | Categories, service settings, questions, frequencies, commission rules and regions |
| `20261227000300_partners.sql` | Partner details, coverage, availability, services, checks and postcode matching |
| `20261227000400_bookings.sql` | Quotes, booking requests, offers, acceptance and the private `booking-photos` bucket |
| `20261227000500_lifecycle.sql` | Payment, regular visits, pauses, moves, cancellation, messages, reviews and cases |
| `20261227000600_catalogue_data.sql` | Launch categories, services, questions, requirements, regions and messages |
| `20261227000700_marketplace_admin.sql` | Marketplace admin functions and reports |
| `20261227000800_function_access.sql` | Stops signed-in and signed-out users calling internal functions. **Always run it after the others:** the functions they add are open to everyone until it runs |

If this project already has the first twelve migrations, take a backup and try the new ones on a branch or staging copy first. They extend existing tables and keep existing subscriptions, jobs and payments.

3. Do **not** run `supabase/seed.sql` in production. It creates test users and data. Never run `tests/db/supabase-shim.sql` against Supabase either: it only exists to imitate Supabase on plain Postgres.
4. Configure Auth:
   - Turn on the email provider with magic links, passwords and email confirmation. Set a minimum password length of 10.
   - Set the Site URL to `https://<your-domain>` and add `https://<your-domain>/auth/callback` to the redirect URLs.
   - Configure custom SMTP, so sign-in emails come from your domain.
5. Create the first admin. Sign up once through `/login`, then run this in the SQL editor:

```sql
insert into public.user_roles (user_id, role) select id, 'admin' from auth.users where email = 'you@yourdomain';
```

   Roles are only ever granted this way, or by another admin. The app never reads roles from user metadata.
6. Set up the launch areas and routes in **Admin, Coverage**. Activating an area requires a confirmed partner. This is only for bin rounds: other services open by themselves wherever an approved partner covers the postcode. Edit services, prices and commission in **Admin, Services**.

## 2. Vercel

1. Import the repository and use the default Next.js build.
2. Set the environment variables from `.env.example` for Production. Use separate values for Preview.
   - Only `NEXT_PUBLIC_*` variables reach the browser: the app URL, the Supabase URL and the anon key.
   - Mark every other variable as sensitive.
   - Set `NEXT_PUBLIC_APP_URL` to the canonical `https://` URL. Twilio signatures and links in messages are built from it.
3. `vercel.json` schedules the cron jobs. Times are UTC.

| Path | Schedule | Purpose |
|---|---|---|
| `/api/cron/tasks` | 06:37 daily (see step 4) | Sends messages, makes Direct Debit changes and takes one-off charges |
| `/api/cron/daily` | 07:17 daily | Rolling schedule, reminders, earnings release, campaign status |
| `/api/cron/payouts` | 09:23 on Fridays | Weekly Stripe Connect transfers |

   Set `CRON_SECRET` to a random string of at least 16 characters, for example from `openssl rand -hex 32`. Vercel sends it as a bearer token. Without it, every cron call is refused.
4. `vercel.json` runs `/api/cron/tasks` once a day because Vercel Hobby allows only daily crons. Messages, Direct Debit changes, charges, and passing an unanswered request to the next partner therefore wait up to a day. Before launch, either move to Vercel Pro and set the schedule back to `*/5 * * * *`, or call `/api/cron/tasks` every 5 minutes from another scheduler with the same bearer token.

## 3. GoCardless (Direct Debit)

1. Get a sandbox access token from manage-sandbox.gocardless.com, and set `GOCARDLESS_ENVIRONMENT=sandbox`.
2. Create a webhook endpoint at `https://<domain>/api/webhooks/gocardless` and put its secret in `GOCARDLESS_WEBHOOK_SECRET`.
3. To issue refunds from the Finance page, ask GoCardless to enable refunds on the account.
4. Go live:
   - Complete GoCardless's onboarding, which includes the Bacs service user and the Direct Debit Guarantee wording.
   - Swap in the live token and secret, and set `GOCARDLESS_ENVIRONMENT=live`.

## 4. Stripe (card one-offs and operator payouts)

1. Set `STRIPE_SECRET_KEY` and `STRIPE_PUBLISHABLE_KEY` (test keys first).
2. Create a **platform** webhook endpoint at `https://<domain>/api/webhooks/stripe`. Set its secret as `STRIPE_WEBHOOK_SECRET` and subscribe it to:
   - `checkout.session.completed`
   - `checkout.session.async_payment_succeeded`
   - `checkout.session.async_payment_failed`
   - `checkout.session.expired`
   - `charge.refunded`
   - `refund.created`
   - `refund.updated`
   - `charge.dispute.created`
   - `transfer.reversed`
3. Turn on Connect with Express accounts, in the UK.
4. Create a **Connect** webhook endpoint (events on connected accounts) at `https://<domain>/api/webhooks/stripe-connect`. Set its secret as `STRIPE_CONNECT_WEBHOOK_SECRET` and subscribe it to:
   - `account.updated`
   - `payout.created`
   - `payout.updated`
   - `payout.paid`
   - `payout.failed`
   - `payout.canceled`
5. Partners onboard from **Partner app, Me, Set up payouts** (`/operator/profile`).

## 5. Twilio (SMS and WhatsApp)

1. Set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and a UK-capable sender in `TWILIO_PHONE_NUMBER`. For WhatsApp, use an approved sender and templates.
2. Set the messaging service's inbound webhook to `https://<domain>/api/webhooks/twilio` (POST). Status callbacks are set on each message automatically.
3. Keep Twilio's Advanced Opt-Out turned on. The app mirrors STOP and START into its consent records.

## 6. Email, address lookup and routing

- **Email:** set `EMAIL_PROVIDER_API_KEY` (Resend-compatible API) and `EMAIL_FROM` on a domain with SPF, DKIM and DMARC set up.
- **Address lookup (optional):** set `ADDRESS_PROVIDER_API_KEY` (Ideal Postcodes). Without it, customers type their address.
- **Routing (optional):** set `GOOGLE_ROUTES_API_KEY` for drive-time estimates. Without it, routes use a straight-line estimate.

## 7. Launch checklist

- [ ] Run the booking funnel with a GoCardless sandbox mandate. The subscription must become **active only** after the `billing_requests.fulfilled` webhook arrives.
- [ ] Approve a one-off by card through Stripe test Checkout. A job must appear only after the webhook.
- [ ] Complete a job in the operator app, including once offline. The earning must appear, and Finance must show matched and balanced.
- [ ] Run payouts to a test connected account, then check the transfer in the Stripe dashboard.
- [ ] Send a test campaign to a consenting test customer. Test the unsubscribe link and an SMS STOP.
- [ ] Set the real support phone and email in **Admin, Settings**. The seeded phone is a placeholder.
- [ ] Complete the legal review items in `docs/COMPLIANCE.md`.
- [ ] Turn on Supabase point-in-time recovery, and the Vercel and Supabase log drains you want.

## Rollback

- The marketplace migrations also change existing functions and constraints. An older build has not been tested against the new database, so restore the backup if you need to go back past them.
- The original migrations only add objects. A failed deploy can be rolled back in Vercel without touching the database.
- Never edit an applied migration. Add a new one instead.
