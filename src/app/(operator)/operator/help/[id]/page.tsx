import { notFound } from "next/navigation";
import { OpBar } from "@/components/operator/bar";
import { opCard, Panel } from "@/components/operator/cards";
import { TicketReply } from "@/components/portal/booking-controls";
import { StatusChip } from "@/components/ui/chip";
import { requireRole } from "@/lib/auth/session";
import { formatShortDate } from "@/lib/domain/dates";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation/schemas";
import { partnerTicketReply } from "../../../partner-actions";

export const metadata = { title: "Case" };
export const dynamic = "force-dynamic";

export default async function PartnerTicketPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireRole("operator", `/operator/help/${id}`);
  if (!uuidSchema.safeParse(id).success) notFound();
  const { data: t } = await (await createClient()).from("support_tickets").select("*, support_ticket_messages(id,from_staff,body,created_at)").eq("id", id).eq("opened_by", user.id).maybeSingle();
  if (!t) notFound();
  const messages = [...(t.support_ticket_messages as { id: string; from_staff: boolean; body: string; created_at: string }[])].sort((a, b) => a.created_at.localeCompare(b.created_at));
  return (
    <><OpBar back={{ href: "/operator/help", label: "Help" }} title={`Case ${t.reference}`} right={<StatusChip status={t.status} />} />
      <div className="flex flex-col gap-3 p-4">
        {[{ id: "first", from_staff: false, body: t.body, created_at: t.created_at }, ...messages].map((m) => <div key={m.id} className={opCard}><p className="text-[15px] text-[#C9D8CF]">{m.from_staff ? "ROTA" : "You"}, {formatShortDate(m.created_at.slice(0, 10))}</p><p className="mt-1 whitespace-pre-line break-words text-lg">{m.body}</p></div>)}
        {t.resolution ? <p className="rounded-[20px] bg-success p-4 text-lg">{t.resolution}</p> : null}
        <Panel><TicketReply ticket={id} action={partnerTicketReply} /></Panel>
      </div></>
  );
}
