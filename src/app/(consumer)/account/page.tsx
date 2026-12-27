import Link from "next/link";
import { ServiceCard } from "@/components/marketing/service-card";
import { PostcodeForm } from "@/components/marketing/postcode-form";
import { PlanCards } from "@/components/portal/plan-cards";
import { SectionTitle } from "@/components/portal/bits";
import { VisitRows } from "@/components/portal/visits";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/card";
import { StatusChip } from "@/components/ui/chip";
import { requireUser } from "@/lib/auth/session";
import { formatDay, formatShortDate } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";
import { firstName } from "@/lib/domain/templates";
import { getBookings, getPartners, getPastVisits, getPlans, getUpcomingVisits } from "@/lib/services/bookings";
import { getCatalogue, servicesAt } from "@/lib/services/catalogue";
import { getCustomerHome } from "@/lib/services/portal";
import { must } from "@/lib/supabase/must";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Your account" };

function greeting() {
  const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: "Europe/London" }).format(new Date()));
  return h < 12 ? "Morning" : h < 18 ? "Afternoon" : "Evening";
}

export default async function AccountOverview() {
  const user = await requireUser("/account");
  const db = await createClient();
  const [home, plans, bookings, upcoming, past, partners, payments, properties] = await Promise.all([
    getCustomerHome(user.id), getPlans(user.id), getBookings(user.id), getUpcomingVisits(user.id, 5), getPastVisits(user.id, 4), getPartners(),
    must(db.from("payment_transactions").select("id,amount_pence,status,charge_date,created_at,description").eq("customer_id", user.id).order("created_at", { ascending: false }).limit(3)),
    must(db.from("properties").select("postcode").eq("customer_id", user.id).is("deleted_at", null).order("created_at").limit(1)),
  ]);
  const postcode = properties[0]?.postcode, at = postcode ? await servicesAt(postcode) : null;
  const have = new Set(plans.map((p) => p.productId));
  const quick = at?.ok ? (await getCatalogue()).flatMap((c) => c.services).filter((s) => at.services.has(s.id) && !have.has(s.id)).sort((a, b) => Number(b.featured) - Number(a.featured)).slice(0, 4) : [];
  const todo: { key: string; text: string; href: string; cta: string }[] = [
    ...bookings.filter((b) => b.stage === "action").map((b) => ({ key: b.id, text: `${b.partner_snapshot?.business_name ?? "A partner"} accepted your ${b.service.name.toLowerCase()}. ${b.kind === "one_off" ? "Pay to confirm it." : "Set up payment to confirm it."}`, href: `/account/bookings/${b.id}`, cta: "Confirm" })),
    ...plans.filter((p) => p.status === "past_due").map((p) => ({ key: p.id, text: `A payment for ${p.name.toLowerCase()} didn't go through.`, href: p.href, cta: "Sort it out" })),
    ...plans.filter((p) => p.kind === "round" && p.status === "pending_mandate").map((p) => ({ key: p.id, text: `Your ${p.name.toLowerCase()} starts once your Direct Debit is confirmed.`, href: p.href, cta: "View" })),
  ];
  const finding = bookings.filter((b) => b.stage === "finding");
  const next = upcoming[0];
  return (
    <div className="flex max-w-[1040px] flex-col gap-9">
      <div>
        <h1 className="text-[36px] font-extrabold leading-tight text-racing">{greeting()}, {firstName(home.profile.full_name)}.</h1>
        <p className="mt-1 text-lg">{next ? <>Next up: <b>{next.service}</b>, {formatDay(next.service_date)}.</> : "Nothing booked right now."}</p>
      </div>

      {todo.length ? <section aria-labelledby="todo"><h2 id="todo" className="sr-only">Needs your attention</h2><ul className="flex flex-col gap-3">{todo.map((t) => <li key={t.key} className="flex flex-wrap items-center justify-between gap-3 rounded-[18px] bg-zest px-5 py-4 text-racing"><p className="font-semibold">{t.text}</p><Link href={t.href} className={buttonVariants({ size: "sm", className: "min-h-11" })}>{t.cta}</Link></li>)}</ul></section> : null}
      {finding.length ? <Link href="/account/bookings?show=pending" className="rounded-[18px] bg-mist px-5 py-4 font-semibold text-racing hover:underline">{finding.length === 1 ? `Waiting for a partner to accept your ${finding[0]!.service.name.toLowerCase()}.` : `${finding.length} requests are waiting for a partner.`}</Link> : null}

      <section><SectionTitle action={plans.length ? <Link href="/account/my-services" className="inline-flex min-h-11 items-center font-semibold text-moss underline">See all</Link> : null}>My services</SectionTitle>
        {plans.length ? <PlanCards plans={plans.slice(0, 4)} /> : <EmptyState title="Nothing on the rota yet" action={<PostcodeForm id="account-postcode" defaultValue={postcode} className="w-full" />}>Enter your postcode to see what local partners can do for you.</EmptyState>}</section>

      <section><SectionTitle action={<Link href="/account/bookings" className="inline-flex min-h-11 items-center font-semibold text-moss underline">All bookings</Link>}>Upcoming</SectionTitle>
        <VisitRows visits={upcoming} partners={partners} empty={<p className="text-muted">Confirmed visits appear here.</p>} /></section>

      {quick.length ? <section><SectionTitle action={<Link href={`/services?postcode=${encodeURIComponent(postcode!)}`} className="inline-flex min-h-11 items-center font-semibold text-moss underline">See all</Link>}>Available at {postcode}</SectionTitle><ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">{quick.map((s) => <li key={s.id}><ServiceCard s={s} postcode={postcode} availability={at?.ok ? at.services.get(s.id) : undefined} /></li>)}</ul></section> : null}

      <div className="grid gap-8 lg:grid-cols-2">
        <section><SectionTitle action={<Link href="/account/history" className="inline-flex min-h-11 items-center font-semibold text-moss underline">See all</Link>}>Recent visits</SectionTitle><VisitRows visits={past} partners={partners} empty={<p className="text-muted">Completed visits appear here.</p>} /></section>
        <section><SectionTitle action={<Link href="/account/payments" className="inline-flex min-h-11 items-center font-semibold text-moss underline">See all</Link>}>Payments</SectionTitle>
          {payments.length ? <ul className="divide-y divide-line rounded-[16px] border border-line bg-white">{payments.map((p) => <li key={p.id} className="flex items-center justify-between gap-3 px-5 py-4"><span><b>{formatPence(Number(p.amount_pence))}</b><span className="block text-sm text-muted">{p.description ?? "Payment"} · {formatShortDate(p.charge_date ?? p.created_at.slice(0, 10))}</span></span><StatusChip status={p.status} /></li>)}</ul> : <p className="text-muted">No payments yet.</p>}</section>
      </div>
    </div>
  );
}
