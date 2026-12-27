# Compliance notes

This document describes what the software does to support UK legal and regulatory obligations, and lists what still needs a person, a policy or legal advice.

**The software does not, on its own, make the business compliant.** Compliance depends on how Rota is operated, on its contracts and published policies, and on decisions only the business can make. Every item below marked **Action** needs an owner before launch. None of this is legal advice. Have a UK solicitor review the published terms, privacy notice and marketing practice before taking real customers.

## 1. Personal data (UK GDPR, Data Protection Act 2018)

**What the software does**

- Customer, operator and payment data is stored in Supabase Postgres. Row-level security is enabled on every table, and the tests in `tests/integration/security-rls.test.ts` check it:
  - customers see only their own records;
  - operators see only the jobs assigned to them;
  - staff access depends on roles in `user_roles`, which only admins can change.
- Card and bank details never reach Rota. GoCardless and Stripe hold them, and Rota stores only references and statuses.
- Proof photos and operator documents live in private Storage buckets. They are served through short-lived signed URLs, and only to the job's customer, the assigned operator and staff.
- Staff actions on customers, money, schedules and settings are written to `audit_logs`.
- No analytics, advertising pixels or third-party trackers are loaded. Marketing emails carry no open-tracking pixel. The only engagement recorded is a click on a campaign's own offer link (`/c/<id>`), which is stored against that message.

**Action**

- [ ] Register with the ICO and pay the data protection fee.
- [ ] Have `content/legal/privacy.md` reviewed. It is marked `reviewed: false`. It names processors: Supabase, Vercel, GoCardless, Stripe, Twilio, the email provider and, if used, Ideal Postcodes and Google. Check the list matches the providers you actually sign up with, and put a data processing agreement in place with each.
- [ ] Choose data regions. Supabase should be in London. Vercel functions should use the `lhr1` region. Record any transfers outside the UK. The current preview project (`rota`) is in Ireland (`eu-west-1`). That is an EU adequacy transfer, so record it, or move production data to a London project before launch.
- [ ] **Retention is stated but not automated.** The privacy notice says photos are kept for 12 months and account data for up to 6 years after a customer leaves. No scheduled job deletes them yet. Either add one, or run a documented manual process.
- [ ] **Subject access, correction and erasure are handled by email**, through the support address in Admin, Settings. There is no self-service export or deletion yet. Keep a log of requests and reply within one month. Erasure has to keep accounting records (the ledger and payments), so anonymise those rather than delete them.
- [ ] Write an internal breach-response procedure. A reportable breach must go to the ICO within 72 hours.

## 2. Marketing consent (PECR)

**What the software does**

- Transactional messages and marketing messages are kept separate. Message templates have a `category`, and marketing sends check consent at send time, in `notifications.ts`, not only when the campaign is built.
- Marketing consent is opt-in. The checkout checkbox is unticked by default; its wording covers email and text, and account settings let customers change each channel separately. Every grant or withdrawal is stored in the append-only `consent_events` table, one row per channel, with:
  - the channel;
  - the wording the person saw (`wording`);
  - the source;
  - a timestamp.
- Every marketing email has a one-click unsubscribe link: a `List-Unsubscribe` header plus an in-body link to `/unsubscribe/<token>`. It works without signing in.
- An SMS **STOP** reply turns off SMS marketing and transactional SMS, and is recorded in the consent history. **START** turns transactional SMS back on. It does not restore marketing consent: that needs a fresh opt-in. Twilio's own opt-out handling stays on as a second safeguard.
- Campaign audiences leave out anyone without consent for that channel, and the admin screen shows how many were excluded and why.

**Action**

- [ ] Approve the consent wording in the booking funnel and account settings.
- [ ] Decide whether to rely on the "soft opt-in" for existing customers. The software does not assume it.
- [ ] Do not import contact lists without records of consent.

## 3. Direct Debit and payments

**What the software does**

- Subscriptions are taken through GoCardless Billing Requests. GoCardless shows the mandate pages and the Direct Debit Guarantee.
- A subscription becomes active only once a verified webhook confirms the mandate. Nothing is marked paid on the browser's word.
- Payments, refunds and operator earnings are posted to a double-entry ledger, and each provider event is recorded only once. The Finance page checks reconciliation.
- One-off services are charged only after the customer approves a priced quote in their account.

**Action**

- [ ] Complete GoCardless onboarding, including your Bacs service user name.
- [ ] Have GoCardless confirm the Guarantee text and how advance notice will work. The Guarantee wording is in `content/legal/direct-debit-guarantee.md`. It is marked `reviewed: true` because it follows the standard published text, but the company name must match your registered name.
- [ ] **Price changes:** staff can change prices in Admin, Settings, and new prices apply to new sign-ups. Changing an existing subscriber's amount needs advance notice, as the Guarantee and the FAQ promise. The software does not yet send a price-change notice automatically: send one yourself, and allow 10 working days, before changing any subscription amount.
- [ ] **"13 cleans over 12 payments":**
  - The account page says skipped cleans aren't charged separately, because the monthly price averages 13 cleans over 12 payments.
  - Under this model, skipping does not reduce what the customer pays.
  - Make sure the terms and the pricing page say this clearly *before* sign-up. Consumer-protection rules expect price information to be clear and up front.
- [ ] Review the customer terms (`content/legal/terms.md`, marked `reviewed: false`):
  - cancellation rights for distance contracts, including the 14-day cancellation period and how it applies once service has started;
  - missed-clean and access policies;
  - complaints handling.
- [ ] Have an accountant review the ledger accounts. In particular, check the VAT treatment of the 75/25 split, and whether Rota is acting as principal or agent.

## 4. Published claims to confirm

These statements appear on the website or in messages. Each must be true in practice.

| Claim | Where | Check |
|---|---|---|
| "We use biodegradable cleaning products and collect our waste water rather than leaving it in the street." | FAQ | Operators must have the equipment, and follow the waste-water rules in section 6. |
| "No contract and no cancellation fee." | FAQ | Must match the terms. |
| "We text you the evening before." | FAQ | Day-before reminders are queued by the daily job. Anyone who replied STOP or turned off texts gets no SMS, so check the wording is still true for them. |
| "We tell you at least 10 working days before any change to the amount or date." | FAQ, Guarantee | Needs the manual price-change process in section 3. |
| Support phone "0191 496 0123" | Seeded default, shown on the contact page | **This is a placeholder from the Ofcom drama range. Replace it in Admin, Settings before launch.** |
| Support email | Seeded default | Replace it in Admin, Settings with an inbox someone monitors. |

Prices, skip limits, the service interval and cutoffs shown on the site come from the database, so they always match what the system enforces.

## 5. Marketplace responsibilities

**What the software does**

- Shows the business that accepted a booking, its legal form and company number, and the checks staff marked as verified.
- Requires different documents for different services. When a document that a service needs expires, new requests for it stop.
- Records the price and wording each customer approved, and the version of the partner terms each partner accepted.
- Holds a partner's pay for a disputed visit while its case is open.

**Action**

- [ ] **Checks are only as good as the person doing them.** The software stores a document and a decision. It doesn't confirm anything with an insurer, Companies House, the DBS or the Home Office. Write down how staff check each type.
- [ ] **Principal or agent.** Confirm ROTA's legal role with a solicitor and an accountant. It decides who the customer's contract is with, who accounts for VAT, and what receipts must say.
- [ ] **Holding customer money.** Get advice on whether collecting payments for partners falls under the Payment Services Regulations 2017, and whether the current Stripe Connect set-up covers it.
- [ ] **Partner terms** (`content/legal/partner-terms.md`, `reviewed: false`) need a solicitor. Platforms that rank or restrict business users also have duties to explain how they do it.
- [ ] **Regulated trades.** Gas, electrical and similar work isn't in the launch list. Before adding it, set up a qualification requirement and take advice.
- [ ] **Work in people's homes.** Decide which services need a DBS check, and confirm which level you may lawfully ask for.

## 6. Operators: waste, water and working arrangements

**What the software does**

- Records each operator's vetting and documents in a private bucket:
  - insurance;
  - identity;
  - right to work;
  - waste carrier registration.
- Requires a confirmed operator before an area can go live.
- Records proof photos and reasons for missed bins on every job.

**Action**

- [ ] **Waste water.** Bin-cleaning waste water must not go into surface-water drains or gullies, which usually lead to rivers. Operators need to:
  - collect the water;
  - dispose of it through foul sewer with the water company's agreement, or through a licensed waste carrier;
  - hold a waste carrier registration where it applies.
  
  Get guidance from the Environment Agency (England) or Natural Resources Wales, and from the local water company.
- [ ] **Employment status.** The operator agreement treats operators as self-employed contractors who are paid per completed job. Employment status is decided by the reality of the working relationship (control, substitution, mutuality of obligation), not by the label. Take advice before setting route assignments, rules or penalties that look like employment.
- [ ] **Insurance.** Make public liability cover (and employer's liability, where operators take on staff) a condition of activation, and check expiry dates. New requests that need an expired document stop by themselves, but nobody is alerted, and jobs already booked and bin rounds carry on. Check expiry dates regularly.
- [ ] **Right to work.** Check it as part of onboarding (activation already requires verified identity and insurance) and keep the evidence. If operators really are self-employed, this is good practice rather than a legal duty, but it protects the business.
- [ ] **Operator payouts and tax.** Operators are paid through Stripe Connect Express, and are responsible for their own tax. Decide whether HMRC's digital platform reporting rules apply to Rota, and register if they do.

## 7. Cookies

Only strictly necessary cookies are set: the Supabase session cookies and short-lived booking-funnel state. There is therefore no consent banner. **If analytics or marketing tags are ever added, a consent mechanism must come first.** The cookie notice in `content/legal/cookies.md` is marked `reviewed: false`.

## 8. Accessibility

Pages use semantic HTML, labelled form controls, visible focus states and brand colours with AA contrast. An automated axe scan (WCAG 2.1 A and AA) has been run on the main pages at phone width. Automated tools find only some problems, and no formal WCAG audit has been done. **Action:** run one before launch.
