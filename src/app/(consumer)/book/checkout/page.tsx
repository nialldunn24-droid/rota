import { Landmark, Lock, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { FunnelShell, FunnelTitle, SubmitBar } from "@/components/consumer/funnel-shell";
import { PendingButton } from "@/components/consumer/pending-button";
import { Notice } from "@/components/ui/card";
import { Checkbox, Field, Input, Textarea } from "@/components/ui/field";
import { MARKETING_CONSENT_WORDING } from "@/lib/domain/consent";
import { addDays, formatDay } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";
import { getSessionUser } from "@/lib/auth/session";
import { billingDayFor } from "@/lib/payments/gocardless/process";
import { priceTable } from "@/lib/services/booking";
import { readFunnel } from "@/lib/services/funnel-state";
import { createClient } from "@/lib/supabase/server";
import { saveDetails, startDirectDebit } from "../actions";

export const metadata = { title: "Checkout" };
export const dynamic = "force-dynamic";

const ERRORS: Record<string, React.ReactNode> = {
  login_required: <>You already have a Rota account with this email. <Link className="underline" href="/login?next=/book/checkout">Log in</Link> to add this home.</>,
  email_mismatch: "Use the email address of the account you're logged in with.",
  duplicate: <>This address already has a Rota plan. <Link className="underline" href="/login?next=/account">Log in</Link> to manage it.</>,
  unavailable: <>Sorry, that slot has just filled up. <Link className="underline" href="/book">Check your postcode again</Link>.</>,
  gocardless_not_configured: "Direct Debit setup isn't available right now. Nothing has been charged. Please try again shortly.",
};

export default async function CheckoutPage({ searchParams }: { searchParams: Promise<{ step?: string; errors?: string; error?: string }> }) {
  const sp = await searchParams;
  const s = await readFunnel();
  if (!s) redirect("/book");
  if (!s.address || !s.bins) redirect("/book/bins");

  if (sp.step === "debit" && s.details) {
    const monthly = (await priceTable(s.sector)).get(s.bins)!;
    let firstPay: string | null = null;
    if (s.firstDate) { const day = billingDayFor(s.firstDate); firstPay = s.firstDate; for (let i = 0; i < 40 && Number(firstPay.slice(8, 10)) !== day; i++) firstPay = addDays(firstPay, 1); }
    return (
      <FunnelShell step={6} back="/book/checkout">
        <FunnelTitle sub="You'll confirm your bank details on GoCardless's secure page, then come straight back here.">Set up Direct Debit</FunnelTitle>
        {sp.error ? <Notice tone="error">{ERRORS[sp.error] ?? "Something went wrong setting up your Direct Debit. Nothing has been charged. Please try again."}</Notice> : null}
        <section className="rounded-[16px] border border-line bg-white p-5" aria-labelledby="ddg">
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 size-7 shrink-0 text-success" aria-hidden />
            <div>
              <h2 id="ddg" className="font-sans text-base font-semibold"><Link href="/legal/direct-debit-guarantee" className="underline">The Direct Debit Guarantee.</Link> Protected by your bank.</h2>
              <p className="mt-1 text-[15px]">{formatPence(monthly, { compact: true })} a month{firstPay ? ` from ${formatDay(firstPay)}` : ""}. We tell you 10 working days before any change.</p>
            </div>
          </div>
        </section>
        <ul className="space-y-3 text-[15px] text-muted">
          <li className="flex gap-3"><Lock className="size-5 shrink-0" aria-hidden />Payments handled securely by GoCardless. We never see your full bank details.</li>
          <li className="flex gap-3"><Landmark className="size-5 shrink-0" aria-hidden />Account holder: {s.details.fullName}. Cancel anytime in your account.</li>
        </ul>
        <form action={startDirectDebit}>
          <SubmitBar><PendingButton size="lg" className="w-full" pendingText="Opening secure page…">Set up Direct Debit</PendingButton></SubmitBar>
        </form>
      </FunnelShell>
    );
  }

  const errs: Record<string, string> = sp.errors ? safeJson(sp.errors) : {};
  const user = await getSessionUser();
  let prefill = s.details;
  if (!prefill && user) {
    const db = await createClient();
    const { data: prof } = await db.from("profiles").select("full_name,email,phone").eq("id", user.id).maybeSingle();
    if (prof) prefill = { fullName: prof.full_name, email: prof.email ?? "", mobile: prof.phone ?? "", accessNotes: null, marketingConsent: false };
  }
  return (
    <FunnelShell step={5} back="/book/plan">
      <FunnelTitle>About you</FunnelTitle>
      <form action={saveDetails} className="flex flex-col gap-5" noValidate>
        <Field id="fullName" label="Full name" error={errs.fullName}><Input name="fullName" autoComplete="name" required defaultValue={prefill?.fullName} /></Field>
        <Field id="email" label="Email" hint="We'll send your confirmation and a sign-in link here." error={errs.email}>
          <Input name="email" type="email" autoComplete="email" required defaultValue={prefill?.email} readOnly={Boolean(user)} />
        </Field>
        <Field id="mobile" label="Mobile (for cleaning updates)" error={errs.mobile}><Input name="mobile" type="tel" autoComplete="tel" inputMode="tel" required defaultValue={prefill?.mobile} /></Field>
        <Field id="accessNotes" label="Access notes (optional)" hint="Gate codes, where the bins live. You can add photos later in your account."><Textarea name="accessNotes" maxLength={500} defaultValue={prefill?.accessNotes ?? undefined} /></Field>
        <Checkbox id="marketing" name="marketing" label={<>{MARKETING_CONSENT_WORDING} <span className="text-muted">(optional)</span></>} defaultChecked={prefill?.marketingConsent} />
        <p className="text-sm text-muted">By continuing you agree to our <Link href="/legal/terms" className="underline">terms</Link>. Read how we use your data in our <Link href="/legal/privacy" className="underline">privacy notice</Link>.</p>
        <SubmitBar><PendingButton size="lg" className="w-full">Continue to payment</PendingButton></SubmitBar>
      </form>
    </FunnelShell>
  );
}

function safeJson(s: string): Record<string, string> {
  try { const v = JSON.parse(s); return v && typeof v === "object" ? v : {}; } catch { return {}; }
}
