import Link from "next/link";
import { notFound } from "next/navigation";
import { ReportForm, TicketReply } from "@/components/portal/booking-controls";
import { Card, Notice } from "@/components/ui/card";
import { StatusChip } from "@/components/ui/chip";
import { requireUser } from "@/lib/auth/session";
import { formatShortDate, formatTime } from "@/lib/domain/dates";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation/schemas";

export const metadata = { title: "Help" };

export default async function TicketPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ booking?: string; visit?: string; kind?: string; new?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const user = await requireUser(`/account/help/${id}`);
  const db = await createClient(), ok = (v?: string) => (uuidSchema.safeParse(v).success ? v : undefined);
  const back = <Link href="/account/help" className="inline-flex min-h-11 items-center font-semibold text-moss underline">Help</Link>;
  if (id === "new") {
    const request = ok(sp.booking);
    const { data: b } = request ? await db.from("booking_requests").select("reference,service_products(name)").eq("id", request).eq("customer_id", user.id).maybeSingle() : { data: null };
    return <div className="flex max-w-[680px] flex-col gap-5"><div>{back}<h1 className="text-[36px] font-extrabold leading-tight text-racing">{b ? "Report a problem" : "Contact ROTA"}</h1>{b ? <p className="text-muted">{(b.service_products as unknown as { name: string }).name}, reference {b.reference}</p> : null}</div>
      {b ? <Notice tone="info">We&apos;ll look into it with the partner. Their pay for a disputed visit is held until it&apos;s settled.</Notice> : null}<ReportForm request={b ? request : undefined} job={ok(sp.visit)} kind={sp.kind} /></div>;
  }
  if (!ok(id)) notFound();
  const { data: t } = await db.from("support_tickets").select("*, support_ticket_messages(id,from_staff,body,created_at)").eq("id", id).eq("opened_by", user.id).maybeSingle();
  if (!t) notFound();
  const messages = [...(t.support_ticket_messages as { id: string; from_staff: boolean; body: string; created_at: string }[])].sort((a, b) => a.created_at.localeCompare(b.created_at));
  return (
    <div className="flex max-w-[680px] flex-col gap-5">
      <div>{back}<div className="flex items-center gap-3"><h1 className="text-[32px] font-extrabold text-racing">Case {t.reference}</h1><StatusChip status={t.status} /></div></div>
      {sp.new ? <Notice tone="success" title="We've got it.">We&apos;ll reply here and by email.</Notice> : null}
      <Card><p className="text-sm text-muted">You, {formatShortDate(t.created_at.slice(0, 10))}</p><p className="mt-1 whitespace-pre-line break-words">{t.body}</p></Card>
      {messages.map((m) => <Card key={m.id} className={m.from_staff ? "bg-mist" : undefined}><p className="text-sm text-muted">{m.from_staff ? "ROTA" : "You"}, {formatShortDate(m.created_at.slice(0, 10))} {formatTime(m.created_at)}</p><p className="mt-1 whitespace-pre-line break-words">{m.body}</p></Card>)}
      {t.resolution ? <Notice tone="success" title="Outcome">{t.resolution}</Notice> : null}
      <TicketReply ticket={t.id} />
    </div>
  );
}
