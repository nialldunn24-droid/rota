import { Check, X } from "lucide-react";
import { OpBar } from "@/components/operator/bar";
import { OpSignOut } from "@/components/operator/sign-out";
import { requireRole } from "@/lib/auth/session";
import { formatDay, ukToday, addDays } from "@/lib/domain/dates";
import { isConfigured } from "@/lib/env";
import { getOperatorProfile } from "@/lib/services/operator";
import { createClient } from "@/lib/supabase/server";
import { addDayOff, openPayoutDashboard, removeDayOff, startPayoutOnboarding } from "./actions";

export const metadata = { title: "Me" };
export const dynamic = "force-dynamic";

const card = "rounded-[20px] bg-racing p-4";
const primary = "flex min-h-16 w-full items-center justify-center rounded-[16px] bg-zest text-lg font-bold text-racing-dark";

export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ stripe?: string; dayoff?: string }> }) {
  const sp = await searchParams;
  const user = await requireRole("operator", "/operator/profile");
  const { op, profile, account, areas } = await getOperatorProfile(user.id);
  const db = await createClient();
  const { data: daysOff } = await db.from("operator_availability").select("id,date,reason").eq("operator_id", user.id).gte("date", ukToday()).order("date");
  const checks: [string, string | null][] = [["Insurance", op.insurance_verified_at], ["Identity", op.identity_verified_at], ["Right to work", op.right_to_work_verified_at], ["Waste carrier", op.waste_compliance_confirmed_at]];
  const stripeReady = isConfigured("stripeConnect");
  return (
    <>
      <OpBar title={profile.full_name || op.display_name} sub={op.status === "approved" ? "Approved operator" : op.status === "applicant" ? "Application in review" : op.status} />
      <div className="flex flex-col gap-3 p-4">
        {sp.stripe === "not_configured" ? <p role="alert" className="rounded-[16px] bg-[#3a1512] p-4 text-lg">Payouts aren&apos;t switched on yet. The office will let you know.</p> : null}
        {sp.stripe === "return" ? <p role="status" className="rounded-[16px] bg-success p-4 text-lg">Thanks. Stripe is checking your details; this page updates when they&apos;re done.</p> : null}

        <section id="payouts" className={card} aria-labelledby="p-h">
          <h2 id="p-h" className="font-display text-xl font-extrabold">Payouts</h2>
          {account?.payouts_enabled ? (
            <>
              <p className="mt-1 text-lg">Paid every Friday{account.bank_last4 ? ` to ••${account.bank_last4}` : ""}.</p>
              {stripeReady ? <form action={openPayoutDashboard} className="mt-3"><button className="flex min-h-16 w-full items-center justify-center rounded-[16px] border-[3px] border-zest text-lg font-bold text-zest">Open Stripe dashboard</button></form> : null}
            </>
          ) : (
            <>
              <p className="mt-1 text-lg">{account ? "Stripe needs a few more details before it can pay you." : "Add your bank details with Stripe so we can pay you."}</p>
              {account?.requirements_due?.length ? <p className="mt-1 text-[15px] text-[#C9D8CF]">Still needed: {account.requirements_due.length} {account.requirements_due.length === 1 ? "item" : "items"}</p> : null}
              <form action={startPayoutOnboarding} className="mt-3"><button className={primary}>{account ? "Finish payout setup" : "Set up payouts"}</button></form>
            </>
          )}
        </section>

        <section className={card} aria-labelledby="c-h">
          <h2 id="c-h" className="font-display text-xl font-extrabold">Checks</h2>
          <ul className="mt-2">
            {checks.map(([k, v]) => (
              <li key={k} className="flex items-center justify-between border-b border-moss py-3 text-lg last:border-0">
                <span>{k}</span>{v ? <span className="flex items-center gap-1 font-bold text-zest"><Check className="size-5" aria-hidden />Verified</span> : <span className="flex items-center gap-1 text-[#F2B8B5]"><X className="size-5" aria-hidden />Not yet</span>}
              </li>
            ))}
          </ul>
        </section>

        <section className={card} aria-labelledby="a-h">
          <h2 id="a-h" className="font-display text-xl font-extrabold">Areas</h2>
          <p className="mt-1 text-lg">{areas.length ? areas.join(", ") : "None yet"}</p>
        </section>

        <section id="days-off" className={card} aria-labelledby="d-h">
          <h2 id="d-h" className="font-display text-xl font-extrabold">Days off</h2>
          <p className="mt-1 text-[15px] text-[#C9D8CF]">Tell us early so the office can arrange cover for your routes.</p>
          {sp.dayoff === "added" ? <p role="status" className="mt-2 font-semibold text-zest">Day off added.</p> : null}
          {sp.dayoff === "invalid" ? <p role="alert" className="mt-2 text-[#F2B8B5]">Pick a date after today.</p> : null}
          {sp.dayoff === "taken" ? <p role="alert" className="mt-2 text-[#F2B8B5]">You already have that day off.</p> : null}
          <ul className="mt-2">
            {(daysOff ?? []).map((d) => (
              <li key={d.id} className="flex items-center justify-between border-b border-moss py-2 text-lg">
                <span>{formatDay(d.date)}{d.reason ? ` · ${d.reason}` : ""}</span>
                <form action={removeDayOff.bind(null, d.id)}><button className="min-h-14 px-3 font-semibold underline">Remove</button></form>
              </li>
            ))}
          </ul>
          <form action={addDayOff} className="mt-3 flex flex-col gap-2">
            <label htmlFor="date" className="font-semibold">Date</label>
            <input id="date" name="date" type="date" required min={addDays(ukToday(), 1)} className="min-h-14 rounded-[12px] border-2 border-op-line bg-op-bg px-3 text-lg text-chalk" />
            <label htmlFor="reason" className="font-semibold">Reason (optional)</label>
            <input id="reason" name="reason" maxLength={120} className="min-h-14 rounded-[12px] border-2 border-op-line bg-op-bg px-3 text-lg text-chalk" />
            <button className="mt-1 flex min-h-16 items-center justify-center rounded-[16px] border-[3px] border-zest text-lg font-bold text-zest">Add day off</button>
          </form>
        </section>

        <section className={card} aria-labelledby="h-h">
          <h2 id="h-h" className="font-display text-xl font-extrabold">Help</h2>
          <p className="mt-1 text-lg">{profile.email}</p>
          <p className="mt-1 text-[15px] text-[#C9D8CF]">Problem on a job? Mark it as &quot;Can&apos;t access&quot; and the office will follow up.</p>
        </section>
        <OpSignOut />
      </div>
    </>
  );
}
