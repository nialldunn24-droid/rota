import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash, Kpi, PageHead, Panel, Table, btnDanger, btnPrimary, inputCls, td } from "@/components/admin/ui";
import { StatusChip } from "@/components/ui/chip";
import { requireRole } from "@/lib/auth/session";
import { addDays, formatDay, formatShortDate, ukToday } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { setOperatorCheck, setOperatorStatus } from "../../actions";

export const metadata = { title: "Operator" };
export const dynamic = "force-dynamic";

const CHECKS = [["insurance", "Public liability insurance", "insurance_verified_at"], ["identity", "Identity", "identity_verified_at"], ["right_to_work", "Right to work", "right_to_work_verified_at"], ["waste", "Waste carrier / water disposal", "waste_compliance_confirmed_at"]] as const;

export default async function OperatorPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  await requireRole("admin", "/admin/operators");
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = await createClient();
  const { data: op } = await db.from("operator_profiles").select("*").eq("user_id", id).maybeSingle();
  if (!op) notFound();
  const today = ukToday();
  const [profile, docs, account, coverage, routes, recent, earnings, transfers] = await Promise.all([
    must(db.from("profiles").select("full_name,email,phone").eq("id", id).single()),
    must(db.from("operator_documents").select("id,doc_type,storage_path,status,expires_on,created_at").eq("operator_id", id).order("created_at", { ascending: false })),
    must(db.from("operator_payout_accounts").select("*").eq("operator_id", id).maybeSingle()),
    must(db.from("operator_coverage").select("confirmed_at, service_areas(sector,name)").eq("operator_id", id).eq("active", true)),
    must(db.from("routes").select("id,service_date,status, route_templates(name), route_stops(count)").eq("operator_id", id).gte("service_date", today).order("service_date").limit(6)),
    must(db.from("jobs").select("status,completion_method").eq("operator_id", id).gte("service_date", addDays(today, -30)).lte("service_date", today)),
    must(db.from("operator_earnings").select("operator_share_pence,status").eq("operator_id", id)),
    must(db.from("marketplace_transfers").select("id,amount_pence,status,period_end,created_at").eq("operator_id", id).order("created_at", { ascending: false }).limit(5)),
  ]);
  // Documents are private; staff get short-lived signed links.
  const signed = docs.length ? (await createAdminClient().storage.from("operator-documents").createSignedUrls(docs.map((d) => d.storage_path), 300)).data ?? [] : [];
  const docUrl = new Map(signed.map((s) => [s.path, s.signedUrl]));
  const done = recent.filter((j) => j.status === "completed");
  const counted = recent.filter((j) => !["cancelled", "skipped", "scheduled"].includes(j.status));
  const sum = (st: string[]) => earnings.filter((e) => st.includes(e.status)).reduce((s, e) => s + Number(e.operator_share_pence), 0);
  return (
    <>
      <PageHead kicker={<Link className="underline" href="/admin/operators">Operators</Link>} title={profile.full_name || op.display_name} actions={<StatusChip status={op.status} />} />
      <Flash ok={sp.ok} error={sp.error} />
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <Kpi label="30-day completion" value={counted.length ? `${Math.round((done.length / counted.length) * 100)}%` : "–"} note={`${done.length} done · ${recent.filter((j) => j.status === "failed").length} failed`} />
        <Kpi label="Proof by QR" value={done.length ? `${Math.round((done.filter((j) => j.completion_method === "qr").length / done.length) * 100)}%` : "–"} note="Rest by photo" />
        <Kpi label="Unpaid earnings" value={formatPence(sum(["pending", "available", "transferring"]))} />
        <Kpi label="Paid to date" value={formatPence(sum(["transferred"]))} />
      </div>
      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="Vetting checks">
          <ul className="divide-y divide-line">
            {CHECKS.map(([key, label, col]) => {
              const at = op[col];
              return (
                <li key={key} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <span><strong>{label}</strong><span className="block text-sm text-muted">{at ? `Verified ${formatShortDate(at.slice(0, 10))}` : "Not verified"}</span></span>
                  <form action={setOperatorCheck}><input type="hidden" name="operator" value={id} /><input type="hidden" name="check" value={key} /><input type="hidden" name="verified" value={String(!at)} />
                    <button className={at ? "text-sm font-semibold text-error underline" : "text-sm font-semibold text-racing underline"}>{at ? "Remove" : "Mark verified"}</button></form>
                </li>
              );
            })}
          </ul>
          <p className="mt-2 text-xs text-muted">Check the documents below before marking verified. Every change is audited.</p>
        </Panel>
        <Panel title="Status">
          {op.status !== "approved" ? (
            <form action={setOperatorStatus} className="mb-4"><input type="hidden" name="operator" value={id} /><input type="hidden" name="status" value="approved" />
              <button className={btnPrimary}>Approve operator</button><p className="mt-1 text-xs text-muted">Needs insurance, identity and right to work verified.</p></form>
          ) : null}
          {op.status === "approved" ? (
            <form action={setOperatorStatus} className="flex flex-wrap items-end gap-2"><input type="hidden" name="operator" value={id} /><input type="hidden" name="status" value="suspended" />
              <label className="flex flex-col gap-1 text-sm font-semibold">Reason<input name="reason" required className={inputCls} placeholder="Insurance lapsed" /></label>
              <button className={btnDanger}>Suspend</button></form>
          ) : null}
          {op.status !== "offboarded" ? (
            <form action={setOperatorStatus} className="mt-3 flex flex-wrap items-end gap-2"><input type="hidden" name="operator" value={id} /><input type="hidden" name="status" value="offboarded" />
              <label className="flex flex-col gap-1 text-sm font-semibold">Reason<input name="reason" required className={inputCls} placeholder="Left the platform" /></label>
              <button className="text-sm font-semibold text-error underline">Offboard</button></form>
          ) : null}
          {routes.length && op.status !== "approved" ? <p className="mt-3 rounded-[10px] bg-[#FFF3DC] p-2.5 text-sm text-[#7A4A00]">{routes.length} upcoming routes are still assigned. Reassign them on <Link className="underline" href="/admin/routes">Routes</Link>.</p> : null}
          <dl className="mt-4 space-y-1 border-t border-line pt-3 text-sm"><div>{profile.email}</div><div>{profile.phone ?? ""}</div><div>Home: {op.home_postcode ?? "–"}</div><div>Areas: {coverage.map((c) => (c.service_areas as unknown as { sector: string } | null)?.sector).join(", ") || "none"}</div></dl>
        </Panel>
      </div>
      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="Documents">
          <Table head={["Type", "Uploaded", "Expires", "Status", ""]} empty="No documents uploaded.">
            {docs.map((d) => <tr key={d.id}><td className={td}>{d.doc_type.replace(/_/g, " ")}</td><td className={td}>{formatShortDate(d.created_at.slice(0, 10))}</td><td className={td}>{d.expires_on ? formatShortDate(d.expires_on) : "–"}</td><td className={td}><StatusChip status={d.status} /></td><td className={td}>{docUrl.get(d.storage_path) ? <a className="font-semibold text-racing underline" href={docUrl.get(d.storage_path)!} target="_blank" rel="noopener">View</a> : null}</td></tr>)}
          </Table>
        </Panel>
        <Panel title="Payouts">
          <p className="text-sm">{account ? (account.payouts_enabled ? `Stripe account connected${account.bank_last4 ? `, bank ••${account.bank_last4}` : ""}.` : `Stripe onboarding incomplete${account.requirements_due.length ? `: ${account.requirements_due.length} items due` : ""}.`) : "Not set up. The operator starts this from Me › Payouts in the app."}</p>
          <Table head={["Week ending", "Amount", "Status"]} empty="No transfers yet." className="mt-3">
            {transfers.map((t) => <tr key={t.id}><td className={td}>{formatShortDate(t.period_end)}</td><td className={td}>{formatPence(Number(t.amount_pence))}</td><td className={td}><StatusChip status={t.status} /></td></tr>)}
          </Table>
        </Panel>
      </div>
      <Panel title="Upcoming routes">
        <Table head={["Day", "Route", "Jobs", "Status"]} empty="No upcoming routes.">
          {routes.map((r) => <tr key={r.id}><td className={td}><Link className="font-semibold text-racing hover:underline" href={`/admin/routes?date=${r.service_date}&route=${r.id}`}>{formatDay(r.service_date)}</Link></td><td className={td}>{(r.route_templates as unknown as { name: string } | null)?.name}</td><td className={td}>{(r.route_stops as unknown as { count: number }[])[0]?.count ?? 0}</td><td className={td}><StatusChip status={r.status} /></td></tr>)}
        </Table>
      </Panel>
    </>
  );
}
