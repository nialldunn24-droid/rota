import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { Card, EmptyState } from "@/components/ui/card";
import { StatusChip } from "@/components/ui/chip";
import { requireUser } from "@/lib/auth/session";
import { formatShortDate } from "@/lib/domain/dates";
import { createClient } from "@/lib/supabase/server";
import { getSupportContact } from "@/lib/services/public-content";

export const metadata = { title: "Help" };

export default async function HelpPage() {
  const user = await requireUser("/account/help");
  const [{ data: tickets }, contact] = await Promise.all([(await createClient()).from("support_tickets").select("id,reference,kind,status,body,created_at").eq("opened_by", user.id).order("created_at", { ascending: false }).limit(50), getSupportContact()]);
  return (
    <div className="flex max-w-[860px] flex-col gap-6">
      <h1 className="text-[36px] font-extrabold text-racing">Help</h1>
      <Card><h2 className="text-xl font-extrabold text-racing">Something not right?</h2><p className="mt-1">For a problem with a visit, open the booking and choose Report a problem. For anything else, send us a message.{contact.email ? <> You can also email <a className="font-semibold underline" href={`mailto:${contact.email}`}>{contact.email}</a>.</> : null}</p>
        <div className="mt-4 flex flex-wrap gap-2"><Link href="/account/help/new" className={buttonVariants()}>Contact ROTA</Link><Link href="/account/bookings?show=completed" className={buttonVariants({ variant: "secondary" })}>Find a booking</Link></div></Card>
      {tickets?.length ? <ul className="divide-y divide-line rounded-[16px] border border-line bg-white">{tickets.map((t) => <li key={t.id}><Link href={`/account/help/${t.id}`} className="flex items-center justify-between gap-4 px-5 py-4 hover:bg-mist"><span className="min-w-0"><b className="text-racing">{t.reference}</b> <span className="text-sm text-muted">{formatShortDate(t.created_at.slice(0, 10))}</span><span className="block truncate">{t.body}</span></span><StatusChip status={t.status} /></Link></li>)}</ul> : <EmptyState title="No cases">Anything you report appears here with our replies.</EmptyState>}
    </div>
  );
}
