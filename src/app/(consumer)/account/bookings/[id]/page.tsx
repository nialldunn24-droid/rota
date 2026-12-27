import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/app/(consumer)/book/confirmation/client";
import { Stars } from "@/components/marketing/reviews";
import { CancelBooking, ChangeFrequency, MessageForm, MoveVisit, PausePlan, PayButton, ResumePlan, ReviewForm, SkipVisit } from "@/components/portal/booking-controls";
import { SectionTitle } from "@/components/portal/bits";
import { buttonVariants } from "@/components/ui/button";
import { Card, Notice } from "@/components/ui/card";
import { StageChip, StatusChip } from "@/components/ui/chip";
import { requireUser } from "@/lib/auth/session";
import { addDays, formatDay, formatShortDate, formatTime, ukToday } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";
import { every } from "@/lib/domain/services";
import { getBooking } from "@/lib/services/bookings";
import { serviceDates } from "@/lib/services/catalogue";
import { signPhotos } from "@/lib/services/portal";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation/schemas";

export const metadata = { title: "Booking" };
const FORM: Record<string, string> = { sole_trader: "Sole trader", partnership: "Partnership", limited_company: "Limited company", llp: "LLP", other: "Business" };

export default async function BookingPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ new?: string; paid?: string; dd?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!uuidSchema.safeParse(id).success) notFound();
  const user = await requireUser(`/account/bookings/${id}`);
  const b = await getBooking(user.id, id);
  if (!b) notFound();
  const today = ukToday(), db = await createClient();
  const upcoming = b.visits.filter((v) => ["scheduled", "in_progress"].includes(v.status)).slice(0, 4), past = b.visits.filter((v) => ["completed", "failed", "skipped"].includes(v.status)).reverse();
  const movable = upcoming.some((v) => v.status === "scheduled") && b.operator_id;
  const { data: spot } = movable ? await db.from("properties").select("postcode,lat,lng").eq("id", b.property.id).single() : { data: null };
  const [dates, photos] = await Promise.all([
    spot ? serviceDates({ productId: b.service.id, postcode: spot.postcode, lat: spot.lat, lng: spot.lng, recurring: b.kind === "recurring", operatorId: b.operator_id }) : [],
    signPhotos(past.flatMap((v) => v.paths.slice(0, 1))),
  ]);
  const partner = b.partner_snapshot?.business_name ?? b.partner?.business_name ?? null, price = formatPence(Number(b.plan?.visit_price_pence ?? b.price_pence));
  const live = !["cancelled", "unfilled", "completed"].includes(b.stage), waiting = b.stage === "action" && Boolean(sp.paid || sp.dd);
  const toReview = past.find((v) => v.status === "completed" && !b.reviewed.has(v.id));
  return (
    <div className="flex max-w-[1040px] flex-col gap-7">
      <div>
        <Link href="/account/bookings" className="inline-flex min-h-11 items-center font-semibold text-moss underline">Bookings</Link>
        <div className="flex flex-wrap items-center gap-3"><h1 className="text-[36px] font-extrabold leading-tight text-racing">{b.service.name}</h1><StageChip stage={b.stage} /></div>
        <p className="mt-1 text-muted">{b.property.address_line1}, {b.property.postcode} · Reference {b.reference}</p>
      </div>

      {sp.new && b.stage === "finding" ? <Notice tone="success" title="Request sent.">We&apos;ll email you as soon as a partner accepts. Nothing has been charged.</Notice> : null}
      {b.stage === "finding" && !sp.new ? <Notice tone="info" title={b.status === "unmatched" ? "We're still looking." : "Waiting for a partner to accept."}>{b.status === "unmatched" ? "The partners we asked couldn't do it, so our team is finding someone." : "We'll email you when they answer."} Nothing has been charged.</Notice> : null}
      {b.stage === "unfilled" ? <Notice tone="warning" title="We couldn't find a partner for this one.">Nothing was charged. <Link className="font-semibold underline" href={`/services/${b.service.slug}?postcode=${encodeURIComponent(b.property.postcode)}`}>Try another date</Link>.</Notice> : null}
      {b.stage === "past_due" ? <Notice tone="error" title="A payment didn't go through.">We&apos;ll retry it. New visits are on hold until it&apos;s settled. <Link className="font-semibold underline" href={`/account/help/new?booking=${b.id}&kind=payment`}>Get help with this payment</Link>.</Notice> : null}
      {b.stage === "action" ? (
        <section className="rounded-[22px] bg-racing p-6 text-chalk md:p-7">
          {waiting ? <><AutoRefresh seconds={5} /><h2 className="text-2xl font-extrabold">Waiting for confirmation</h2><p className="mt-2 max-w-xl text-mist">{sp.paid ? "Stripe" : "GoCardless"} is confirming your {sp.paid ? "payment" : "Direct Debit"}. This page updates by itself. Your booking is confirmed once they tell us it went through. Didn&apos;t finish?</p></>
            : <><h2 className="text-2xl font-extrabold">{partner} can do it</h2><p className="mt-2 max-w-xl text-mist">{b.kind === "one_off" ? `Pay ${price} by card to confirm ${formatDay(b.requested_date)}.` : `Set up a Direct Debit to confirm. ${price} is taken after each completed visit, never before.`}{b.pay_by ? ` We're holding the slot until ${formatDay(b.pay_by.slice(0, 10))}, ${formatTime(b.pay_by)}.` : ""}</p></>}
          <div className="mt-5"><PayButton request={b.id} label={b.kind === "one_off" ? `Pay ${price}` : b.hasMandate ? "Confirm on my Direct Debit" : "Set up Direct Debit"} /></div>
          {b.kind === "recurring" ? <p className="mt-3 text-sm text-mist">Protected by the <Link className="underline" href="/legal/direct-debit-guarantee">Direct Debit Guarantee</Link>.</p> : null}
        </section>
      ) : null}

      <div className="grid items-start gap-6 lg:grid-cols-[1.35fr_1fr]">
        <div className="flex flex-col gap-6">
          {upcoming.length ? (
            <Card><SectionTitle>Coming up</SectionTitle><ul className="divide-y divide-line">{upcoming.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><p className="font-display text-xl font-bold text-racing">{formatDay(v.service_date)}</p>
                {v.status === "scheduled" ? <div className="flex gap-2"><MoveVisit job={v.id} dates={dates} current={v.service_date} />{b.kind === "recurring" ? <SkipVisit job={v.id} date={v.service_date} /> : null}</div> : <StatusChip status={v.status} />}</li>
            ))}</ul>{b.kind === "recurring" && b.stage === "active" ? <p className="mt-3 text-sm text-muted">Later visits are added automatically.</p> : null}</Card>
          ) : null}
          {toReview && partner ? <Card><ReviewForm key={toReview.id} job={toReview.id} partner={partner} /></Card> : null}
          {past.length ? (
            <Card><SectionTitle>Previous visits</SectionTitle><ul className="divide-y divide-line">{past.map((v) => (
              <li key={v.id} className="flex items-center gap-4 py-3">
                {photos.get(v.paths[0] ?? "") ? <a href={photos.get(v.paths[0]!)} target="_blank" rel="noopener" className="relative size-16 shrink-0 overflow-hidden rounded-[12px] bg-sand"><Image src={photos.get(v.paths[0]!)!} alt={`Photo from ${formatDay(v.service_date)}`} fill unoptimized sizes="64px" className="object-cover" /></a> : null}
                <div className="flex-1"><p className="font-semibold">{formatDay(v.service_date)}</p><p className="text-sm text-muted">{v.status === "completed" ? formatPence(Number(v.gross_value_pence)) : v.failure_reason ?? "Not charged"}</p>{b.reviewed.has(v.id) ? <Stars rating={b.reviewed.get(v.id)!} /> : null}</div>
                <div className="flex flex-col items-end gap-1"><StatusChip status={v.status} /><Link href={`/account/help/new?booking=${b.id}&visit=${v.id}`} className="inline-flex min-h-11 items-center text-sm font-semibold text-racing underline">Report a problem</Link></div>
              </li>
            ))}</ul></Card>
          ) : null}
          {b.operator_id ? (
            <Card><SectionTitle>Messages</SectionTitle>
              {b.messages.length ? <ul className="flex flex-col gap-3">{b.messages.map((m) => <li key={m.id} className={`max-w-[85%] rounded-[16px] px-4 py-3 ${m.sender_role === "customer" ? "self-end bg-racing text-white" : "self-start bg-mist"}`}><p className="whitespace-pre-line break-words">{m.body}</p><p className="mt-1 text-xs opacity-80">{m.sender_role === "customer" ? "You" : m.sender_role === "rota" ? "ROTA" : partner} · {formatShortDate(m.created_at.slice(0, 10))}, {formatTime(m.created_at)}</p></li>)}</ul> : <p className="text-muted">Questions about the visit? Messages go through ROTA, so you don&apos;t need to share your number.</p>}
              {live ? <MessageForm request={b.id} to={partner ?? "your partner"} /> : null}
            </Card>
          ) : null}
        </div>

        <div className="flex flex-col gap-6">
          <Card>
            <SectionTitle>Details</SectionTitle>
            <dl className="divide-y divide-line text-[15px]">
              <div className="flex justify-between gap-4 py-2.5"><dt className="text-muted">Price</dt><dd className="font-semibold">{price}{b.kind === "recurring" ? " a visit" : ""}</dd></div>
              <div className="flex justify-between gap-4 py-2.5"><dt className="text-muted">How often</dt><dd className="font-semibold">{b.kind === "recurring" ? every(b.plan?.service_interval_days ?? b.interval_days ?? 0) : "Just once"}</dd></div>
              {b.kind === "one_off" || !b.visits.length ? <div className="flex justify-between gap-4 py-2.5"><dt className="text-muted">Date</dt><dd className="font-semibold">{formatDay(b.order?.scheduled_date ?? b.requested_date)}</dd></div> : null}
              {b.answers.map((a) => <div key={a.key} className="flex justify-between gap-4 py-2.5"><dt className="text-muted">{a.label}</dt><dd className="max-w-[60%] break-words text-right font-semibold">{a.display}</dd></div>)}
            </dl>
            {b.photoUrls.length ? <ul className="mt-3 flex flex-wrap gap-2">{b.photoUrls.map((u, i) => <li key={u}><a href={u} target="_blank" rel="noopener" className="relative block size-16 overflow-hidden rounded-[12px] bg-sand"><Image src={u} alt={`Your photo ${i + 1}`} fill unoptimized sizes="64px" className="object-cover" /></a></li>)}</ul> : null}
          </Card>
          <Card>
            <SectionTitle>Who&apos;s doing it</SectionTitle>
            {partner ? (
              <><p className="text-lg font-bold text-racing">{partner}</p>
                <p className="text-sm text-muted">{[b.partner?.legal_form ? FORM[b.partner.legal_form] : null, b.partner?.company_number ? `Company ${b.partner.company_number}` : null, b.partner?.reviews ? `${b.partner.rating} out of 5 (${b.partner.reviews})` : null].filter(Boolean).join(" · ")}</p>
                {!b.operator_id ? <p className="mt-2 text-[15px]">Asked, but hasn&apos;t accepted yet.</p> : null}
                {b.partner?.checks.length ? <p className="mt-2 text-[15px]">Checked by ROTA: {b.partner.checks.join(", ")}.</p> : null}</>
            ) : <p>We&apos;ll name the partner as soon as one accepts.</p>}
            <p className="mt-3 text-sm text-muted">An independent business that is responsible for the work. ROTA arranges the booking and payment.</p>
            {b.operator_id ? <Link href={`/account/help/new?booking=${b.id}`} className="mt-2 inline-flex min-h-11 items-center font-semibold text-racing underline">Report a problem</Link> : null}
            {b.tickets.map((t) => <Link key={t.id} href={`/account/help/${t.id}`} className="flex min-h-11 items-center justify-between gap-2 text-sm font-semibold text-racing underline">Case {t.reference}<StatusChip status={t.status} /></Link>)}
          </Card>
          {live ? (
            <Card>
              <SectionTitle>Change it</SectionTitle>
              <div className="flex flex-wrap gap-2">
                {b.plan && b.stage === "active" ? <><PausePlan sub={b.plan.id} min={addDays(today, 1)} max={addDays(today, 183)} /><ChangeFrequency sub={b.plan.id} current={b.plan.frequency_id} options={b.frequencies} /></> : null}
                {b.plan && b.stage === "paused" ? <ResumePlan sub={b.plan.id} /> : null}
                <CancelBooking request={b.id} recurring={b.kind === "recurring"} note={b.kind === "recurring" ? "Future visits stop. There's no fee and no notice period, and your other services carry on." : b.stage === "confirmed" ? "You get a full refund of anything you've paid, up to the cut-off." : "Nothing has been charged."} />
              </div>
              <p className="mt-3 text-sm text-muted">{b.service.cancel_cutoff_hours ? `Move, skip or cancel a confirmed visit up to ${b.service.cancel_cutoff_hours} hours before 8am on the day.` : "Confirmed visits can be changed until shortly before the day."}</p>
              <Link href={`/account/properties/${b.property.id}`} className="mt-1 inline-flex min-h-11 items-center font-semibold text-racing underline">Update access details</Link>
            </Card>
          ) : <Link href={`/services/${b.service.slug}?postcode=${encodeURIComponent(b.property.postcode)}`} className={buttonVariants({ variant: "secondary" })}>Book it again</Link>}
        </div>
      </div>
    </div>
  );
}
