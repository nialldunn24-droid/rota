import Image from "next/image";
import { notFound } from "next/navigation";
import { OpBar } from "@/components/operator/bar";
import { JobRow, opCard, Panel } from "@/components/operator/cards";
import { OfferButtons, PartnerReportForm } from "@/components/operator/partner-forms";
import { MessageForm } from "@/components/portal/booking-controls";
import { PartnerStageChip } from "@/components/ui/chip";
import { requireRole } from "@/lib/auth/session";
import { addDays, formatDay, formatShortDate, formatTime, ukToday } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";
import { every } from "@/lib/domain/services";
import { getPartnerJobs, getPartnerRequests, requestPhotos } from "@/lib/services/partner";
import { createClient } from "@/lib/supabase/server";
import { partnerMessage } from "../../../partner-actions";

export const metadata = { title: "Request" };
export const dynamic = "force-dynamic";
const STAGE_TEXT: Record<string, string> = { awaiting_customer: "You accepted. We've asked the customer to confirm payment. Keep the day free: we'll email you the moment it's confirmed.", confirmed: "Confirmed. The address and access notes are on each visit.", completed: "All done.", cancelled: "This booking was cancelled.", closed: "This request is closed. You don't need to do anything." };

export default async function RequestPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireRole("operator", `/operator/requests/${id}`);
  const r = (await getPartnerRequests()).find((x) => x.request_id === id);
  if (!r) notFound();
  const mine = ["awaiting_customer", "confirmed", "completed"].includes(r.stage), today = ukToday();
  const [photos, jobs, messages] = await Promise.all([
    requestPhotos(r), mine ? getPartnerJobs(addDays(today, -90), addDays(today, 180)).then((x) => x.filter((j) => j.request_id === id && j.status !== "cancelled")) : [],
    mine ? (await createClient()).from("booking_messages").select("id,sender_role,body,created_at").eq("request_id", id).order("created_at").limit(100).then((x) => x.data ?? []) : [],
  ]);
  const per = r.kind === "recurring" ? " a visit" : "";
  return (
    <>
      <OpBar back={{ href: "/operator/requests", label: "Requests" }} title={r.service} right={<PartnerStageChip stage={r.stage} />} />
      <div className="flex flex-col gap-3 p-4">
        {STAGE_TEXT[r.stage] ? <p className={`${opCard} text-lg`}>{STAGE_TEXT[r.stage]}</p> : <p className="text-[17px]">Answer by {formatDay(r.expires_at.slice(0, 10))}, {formatTime(r.expires_at)}. After that it goes to someone else.</p>}
        <dl className={`${opCard} text-lg`}>
          <div className="flex justify-between gap-4 border-b border-moss py-2.5"><dt>{r.kind === "recurring" ? "First visit" : "Date"}</dt><dd className="font-bold">{formatDay(r.requested_date)}</dd></div>
          <div className="flex justify-between gap-4 border-b border-moss py-2.5"><dt>How often</dt><dd className="font-bold">{r.kind === "recurring" && r.interval_days ? every(r.interval_days) : "Once"}</dd></div>
          <div className="flex justify-between gap-4 py-2.5"><dt>Area</dt><dd className="text-right font-bold">{r.district}{r.town ? `, ${r.town}` : ""}</dd></div>
        </dl>
        {r.answers.length ? <section className={opCard}><h2 className="font-display text-xl font-extrabold">The job</h2><dl className="mt-1 text-lg">{r.answers.map((a) => <div key={a.key} className="border-b border-moss py-2.5 last:border-0"><dt className="text-[15px] text-[#C9D8CF]">{a.label}</dt><dd className="whitespace-pre-line break-words">{a.display}</dd></div>)}</dl></section> : null}
        {photos.length ? <ul className="grid grid-cols-3 gap-2">{photos.map((u, i) => <li key={u}><a href={u} target="_blank" rel="noopener" className="relative block aspect-square overflow-hidden rounded-[16px] bg-racing"><Image src={u} alt={`Customer photo ${i + 1}`} fill unoptimized sizes="33vw" className="object-cover" /></a></li>)}</ul> : null}
        <dl className={`${opCard} text-lg`}>
          <div className="flex justify-between border-b border-moss py-2.5"><dt>Customer pays{per}</dt><dd>{formatPence(r.price_pence)}</dd></div>
          <div className="flex justify-between border-b border-moss py-2.5"><dt>ROTA commission, {r.commission_bps / 100}%</dt><dd>−{formatPence(r.price_pence - r.earning_pence)}</dd></div>
          <div className="flex justify-between py-2.5 font-bold text-zest"><dt>You earn{per}</dt><dd>{formatPence(r.earning_pence)}</dd></div>
        </dl>
        {r.stage === "new" ? <><p className="text-[15px] text-[#C9D8CF]">You&apos;ll get the full address once the customer has confirmed.</p><OfferButtons offer={r.offer_id} earn={formatPence(r.earning_pence)} /></> : null}
        {jobs.length ? <section><h2 className="mb-2 mt-2 text-lg font-bold">Visits</h2><ul className="flex flex-col gap-2.5">{jobs.map((j) => <li key={j.job_id}><JobRow j={j} /></li>)}</ul></section> : null}
        {mine ? (
          <Panel><h2 className="font-display text-xl font-extrabold text-racing">Messages</h2>
            {messages.length ? <ul className="mt-3 flex flex-col gap-2">{messages.map((m) => <li key={m.id} className={`max-w-[85%] rounded-[16px] px-4 py-3 ${m.sender_role === "partner" ? "self-end bg-racing text-white" : "self-start bg-mist"}`}><p className="whitespace-pre-line break-words">{m.body}</p><p className="mt-1 text-xs">{m.sender_role === "partner" ? "You" : m.sender_role === "rota" ? "ROTA" : "Customer"} · {formatShortDate(m.created_at.slice(0, 10))}, {formatTime(m.created_at)}</p></li>)}</ul> : null}
            <MessageForm request={id} to="the customer" action={partnerMessage} /></Panel>
        ) : null}
        {mine ? <details className="rounded-[20px] border-2 border-op-line p-4"><summary className="min-h-8 cursor-pointer text-lg font-bold">Can&apos;t do this job, or have a problem?</summary><div className="mt-3"><Panel><PartnerReportForm request={id} /></Panel></div></details> : null}
        <p className="text-[15px] text-[#C9D8CF]">Reference {r.reference}</p>
      </div>
    </>
  );
}
