import Link from "next/link";
import { PageHead, Panel, Table, td } from "@/components/admin/ui";
import { StatusChip } from "@/components/ui/chip";
import { requireRole } from "@/lib/auth/session";
import { addDays, ukToday } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";

export const metadata = { title: "Operators" };
export const dynamic = "force-dynamic";

export default async function OperatorsPage() {
  await requireRole("admin", "/admin/operators");
  const db = await createClient();
  const since = addDays(ukToday(), -30);
  const [ops, accounts, jobs, earnings, coverage] = await Promise.all([
    must(db.from("operator_profiles").select("user_id,display_name,status,home_postcode,insurance_verified_at,identity_verified_at,right_to_work_verified_at,waste_compliance_confirmed_at,created_at").order("status").order("display_name")),
    must(db.from("operator_payout_accounts").select("operator_id,payouts_enabled,details_submitted")),
    must(db.from("jobs").select("operator_id,status").gte("service_date", since).lte("service_date", ukToday()).not("operator_id", "is", null)),
    must(db.from("operator_earnings").select("operator_id,operator_share_pence,status").neq("status", "reversed")),
    must(db.from("operator_coverage").select("operator_id, service_areas(sector)").eq("active", true)),
  ]);
  return (
    <>
      <PageHead title="Operators" kicker="Vetting, coverage, performance and payouts" />
      <Panel>
        <Table head={["Operator", "Status", "Checks", "Areas", "30-day completion", "Unpaid earnings", "Payouts"]}>
          {ops.map((o) => {
            const checks = [o.insurance_verified_at, o.identity_verified_at, o.right_to_work_verified_at, o.waste_compliance_confirmed_at].filter(Boolean).length;
            const js = jobs.filter((j) => j.operator_id === o.user_id && j.status !== "cancelled" && j.status !== "skipped");
            const done = js.filter((j) => j.status === "completed").length;
            const unpaid = earnings.filter((e) => e.operator_id === o.user_id && e.status !== "transferred").reduce((s, e) => s + Number(e.operator_share_pence), 0);
            const acct = accounts.find((a) => a.operator_id === o.user_id);
            return (
              <tr key={o.user_id}>
                <td className={td}><Link href={`/admin/operators/${o.user_id}`} className="font-semibold text-racing hover:underline">{o.display_name}</Link><span className="block text-xs text-muted">{o.home_postcode}</span></td>
                <td className={td}><StatusChip status={o.status} /></td>
                <td className={td}><span className={checks === 4 ? "text-success" : "text-[#7A4A00]"}>{checks} of 4</span></td>
                <td className={td}>{coverage.filter((c) => c.operator_id === o.user_id).map((c) => (c.service_areas as unknown as { sector: string } | null)?.sector).join(", ") || "–"}</td>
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
