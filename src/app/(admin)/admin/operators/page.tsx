import Link from "next/link";
import { PageHead, Panel, Table, Tabs, td } from "@/components/admin/ui";
import { StatusChip } from "@/components/ui/chip";
import { requireRole } from "@/lib/auth/session";
import { addDays, ukToday } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";

export const metadata = { title: "Partners" };
export const dynamic = "force-dynamic";

export default async function OperatorsPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const { show } = await searchParams;
  await requireRole("admin", "/admin/operators");
  const db = await createClient();
  const since = addDays(ukToday(), -30);
  const [ops, accounts, jobs, earnings, areas, services, checks] = await Promise.all([
    must(db.from("operator_profiles").select("user_id,display_name,status,home_postcode,business_name,town,submitted_at,created_at").order("status").order("display_name")),
    must(db.from("operator_payout_accounts").select("operator_id,payouts_enabled,details_submitted")),
    must(db.from("jobs").select("operator_id,status").gte("service_date", since).lte("service_date", ukToday()).not("operator_id", "is", null)),
    must(db.from("operator_earnings").select("operator_id,operator_share_pence,status").neq("status", "reversed")),
    must(db.from("partner_areas").select("operator_id,code")),
    must(db.from("partner_services").select("operator_id,status")),
    must(db.from("partner_checks").select("operator_id,status,expires_on")),
  ]);
  const waiting = (o: (typeof ops)[number]) => (o.status === "applicant" && Boolean(o.submitted_at)) || (o.status === "approved" && (services.some((x) => x.operator_id === o.user_id && x.status === "pending") || checks.some((c) => c.operator_id === o.user_id && c.status === "pending")));
  const toReview = ops.filter(waiting).length, list = ops.filter((o) => (!show ? true : show === "review" ? waiting(o) : o.status === show));
  return (
    <>
      <PageHead title="Partners" />
      <Tabs items={[["", "All"], ["review", "To review"], ["approved", "Approved"], ["applicant", "Applying"], ["suspended", "Suspended"]].map(([k, l]) => ({ href: `/admin/operators${k ? `?show=${k}` : ""}`, label: `${l}${k === "review" && toReview ? ` (${toReview})` : ""}`, active: (show ?? "") === k }))} />
      <Panel>
        <Table empty="No partners here." head={["Partner", "Status", "To check", "Services", "Areas", "30-day completion", "Unpaid earnings", "Payouts"]}>
          {list.map((o) => {
            const pending = checks.filter((c) => c.operator_id === o.user_id && c.status === "pending").length + services.filter((x) => x.operator_id === o.user_id && x.status === "pending").length, codes = areas.filter((x) => x.operator_id === o.user_id).map((x) => x.code);
            const js = jobs.filter((j) => j.operator_id === o.user_id && j.status !== "cancelled" && j.status !== "skipped");
            const done = js.filter((j) => j.status === "completed").length;
            const unpaid = earnings.filter((e) => e.operator_id === o.user_id && e.status !== "transferred").reduce((s, e) => s + Number(e.operator_share_pence), 0);
            const acct = accounts.find((a) => a.operator_id === o.user_id);
            return (
              <tr key={o.user_id}>
                <td className={td}><Link href={`/admin/operators/${o.user_id}`} className="font-semibold text-racing hover:underline">{o.business_name ?? o.display_name}</Link><span className="block text-xs text-muted">{o.town ?? o.home_postcode}</span></td>
                <td className={td}><StatusChip status={o.status === "applicant" && !o.submitted_at ? "draft" : o.status} /></td>
                <td className={td}>{pending ? <span className="font-semibold text-[#7A4A00]">{pending}</span> : "–"}</td>
                <td className={td}>{services.filter((x) => x.operator_id === o.user_id && x.status === "approved").length}</td>
                <td className={td}>{codes.length > 4 ? `${codes.slice(0, 4).join(", ")} and ${codes.length - 4} more` : codes.join(", ") || "–"}</td>
                <td className={td}>{js.length ? `${Math.round((done / js.length) * 100)}% (${done}/${js.length})` : "–"}</td>
                <td className={td}>{formatPence(unpaid)}</td>
                <td className={td}>{acct?.payouts_enabled ? <span className="text-success">Connected</span> : acct ? <span className="text-[#7A4A00]">Verify bank</span> : <span className="text-muted">Not set up</span>}</td>
              </tr>
            );
          })}
        </Table>
      </Panel>
    </>
  );
}
