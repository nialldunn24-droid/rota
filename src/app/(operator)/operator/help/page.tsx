import Link from "next/link";
import { OpBar } from "@/components/operator/bar";
import { Panel } from "@/components/operator/cards";
import { PartnerReportForm } from "@/components/operator/partner-forms";
import { StatusChip } from "@/components/ui/chip";
import { requireRole } from "@/lib/auth/session";
import { formatShortDate } from "@/lib/domain/dates";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Help" };
export const dynamic = "force-dynamic";

export default async function PartnerHelpPage() {
  const user = await requireRole("operator", "/operator/help");
  const { data } = await (await createClient()).from("support_tickets").select("id,reference,status,body,created_at").eq("opened_by", user.id).order("created_at", { ascending: false }).limit(30);
  return (
    <><OpBar back={{ href: "/operator/profile", label: "Me" }} title="Help" />
      <div className="flex flex-col gap-3 p-4">
        <Panel><PartnerReportForm /></Panel>
        {data?.length ? <ul className="flex flex-col gap-2.5">{data.map((t) => <li key={t.id}><Link href={`/operator/help/${t.id}`} className="flex items-center justify-between gap-3 rounded-[20px] bg-white p-4 text-racing-dark"><span className="min-w-0"><b>{t.reference}</b> <span className="text-sm">{formatShortDate(t.created_at.slice(0, 10))}</span><span className="block truncate">{t.body}</span></span><StatusChip status={t.status} /></Link></li>)}</ul> : null}
      </div></>
  );
}
