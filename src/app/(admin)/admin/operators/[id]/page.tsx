import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash, Kpi, PageHead, Panel, Table, btnDanger, btnPrimary, inputCls, lab, td } from "@/components/admin/ui";
import { StatusChip } from "@/components/ui/chip";
import { requireRole } from "@/lib/auth/session";
import { addDays, formatDay, formatShortDate, ukToday } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { setOperatorStatus } from "../../actions";
import { returnApplication, setCommission, setPartnerCheck, setPartnerService } from "../../market-actions";

export const metadata = { title: "Partner" };
export const dynamic = "force-dynamic";


export default async function OperatorPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  await requireRole("admin", "/admin/operators");
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = await createClient();
  const { data: op } = await db.from("operator_profiles").select("*").eq("user_id", id).maybeSingle();
  if (!op) notFound();
  const today = ukToday();
  const [profile, docs, account, coverage, routes, recent, earnings, transfers, services, partnerAreas, checks, reqs, catReqs, prodReqs, rules, gaps] = await Promise.all([
    must(db.from("profiles").select("full_name,email,phone").eq("id", id).single()),
    must(db.from("operator_documents").select("id,doc_type,requirement_key,storage_path,status,expires_on,created_at").eq("operator_id", id).order("created_at", { ascending: false })),
    must(db.from("operator_payout_accounts").select("*").eq("operator_id", id).maybeSingle()),
    must(db.from("operator_coverage").select("confirmed_at, service_areas(sector,name)").eq("operator_id", id).eq("active", true)),
    must(db.from("routes").select("id,service_date,status, route_templates(name), route_stops(count)").eq("operator_id", id).gte("service_date", today).order("service_date").limit(6)),
    must(db.from("jobs").select("status,completion_method").eq("operator_id", id).gte("service_date", addDays(today, -30)).lte("service_date", today)),
    must(db.from("operator_earnings").select("operator_share_pence,status").eq("operator_id", id)),
    must(db.from("marketplace_transfers").select("id,amount_pence,status,period_end,created_at").eq("operator_id", id).order("created_at", { ascending: false }).limit(5)),
    must(db.from("partner_services").select("*, service_products(name,category_id,pricing_source,unit_label)").eq("operator_id", id)), must(db.from("partner_areas").select("code").eq("operator_id", id).order("code")),
    must(db.from("partner_checks").select("*").eq("operator_id", id)), must(db.from("verification_requirements").select("*").order("sort_order")), must(db.from("category_requirements").select("*")), must(db.from("product_requirements").select("*")),
    must(db.from("commission_rules").select("*, service_products(name)").eq("operator_id", id).order("effective_from", { ascending: false })), must(db.rpc("partner_application_gaps", { p_operator: id })) as unknown as Promise<string[]>,
  ]);
  type Svc = { name: string; category_id: string; pricing_source: string; unit_label: string | null };
  const offered = services.map((x) => ({ ...x, p: x.service_products as unknown as Svc }));
  const needs = reqs.flatMap((r) => { const by = offered.filter((x) => prodReqs.some((q) => q.product_id === x.product_id && q.requirement_key === r.key) || catReqs.some((q) => q.category_id === x.p.category_id && q.requirement_key === r.key)).map((x) => x.p.name); const c = checks.find((x) => x.requirement_key === r.key); return r.applies_to_all || by.length || c ? [{ ...r, by, c, doc: docs.find((d) => d.requirement_key === r.key) }] : []; });
  // Documents are private; staff get short-lived signed links.
  const signed = docs.length ? (await createAdminClient().storage.from("operator-documents").createSignedUrls(docs.map((d) => d.storage_path), 300)).data ?? [] : [];
  const docUrl = new Map(signed.map((s) => [s.path, s.signedUrl]));
  const done = recent.filter((j) => j.status === "completed");
  const counted = recent.filter((j) => !["cancelled", "skipped", "scheduled"].includes(j.status));
  const sum = (st: string[]) => earnings.filter((e) => st.includes(e.status)).reduce((s, e) => s + Number(e.operator_share_pence), 0);
  return (
    <>
      <PageHead kicker={<Link className="underline" href="/admin/operators">Partners</Link>} title={op.business_name || profile.full_name || op.display_name} actions={<StatusChip status={op.status} />} />
      <Flash ok={sp.ok} error={sp.error} />
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <Kpi label="30-day completion" value={counted.length ? `${Math.round((done.length / counted.length) * 100)}%` : "–"} note={`${done.length} done · ${recent.filter((j) => j.status === "failed").length} failed`} />
        <Kpi label="Proof by QR" value={done.length ? `${Math.round((done.filter((j) => j.completion_method === "qr").length / done.length) * 100)}%` : "–"} note="Rest by photo" />
        <Kpi label="Unpaid earnings" value={formatPence(sum(["pending", "available", "transferring"]))} />
        <Kpi label="Paid to date" value={formatPence(sum(["transferred"]))} />
      </div>
      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="Checks">
          <ul className="divide-y divide-line">
            {needs.map((r) => {
              const expired = r.c?.status === "verified" && r.c.expires_on && r.c.expires_on < today;
              return (
                <li key={r.key} className="py-3">
                  <div className="flex flex-wrap items-start justify-between gap-2"><span><strong>{r.label}</strong><span className="block text-sm text-muted">{r.applies_to_all ? "Needed by every partner" : r.by.length ? `Needed for ${r.by.join(", ").toLowerCase()}` : "Not needed for current services"}{r.c?.expires_on ? `. Expires ${formatShortDate(r.c.expires_on)}` : ""}{r.c?.note ? `. Note: ${r.c.note}` : ""}</span></span>
                    <span className="flex items-center gap-3">{r.doc && docUrl.get(r.doc.storage_path) ? <a className="text-sm font-semibold text-racing underline" href={docUrl.get(r.doc.storage_path)!} target="_blank" rel="noopener">Open document</a> : null}{r.c ? <StatusChip status={expired ? "expired" : r.c.status === "pending" ? "review" : r.c.status} /> : <span className="text-sm font-semibold text-error">Missing</span>}</span></div>
                  <details className="mt-1"><summary className="min-h-8 cursor-pointer text-sm font-semibold text-racing underline">{r.c?.status === "verified" ? "Change" : "Decide"}</summary>
                    <form action={setPartnerCheck} className="mt-2 flex flex-wrap items-end gap-2"><input type="hidden" name="operator" value={id} /><input type="hidden" name="requirement" value={r.key} />
                      {r.expires ? <label className={lab}>Expires<input name="expires" type="date" min={today} defaultValue={r.c?.expires_on ?? r.doc?.expires_on ?? ""} className={inputCls} /></label> : null}<label className={lab}>Note<input name="note" placeholder="Sent to the partner if rejected" className={inputCls} /></label>
                      <button name="status" value="verified" className={btnPrimary}>Verified</button><button name="status" value="rejected" className={btnDanger}>Reject</button></form></details>
                </li>
              );
            })}
          </ul>
          <p className="mt-2 text-sm text-muted">Open the document and check it before marking it verified. Customers are shown what you verify here, and every change is logged.</p>
        </Panel>
        <Panel title="Status">
          {op.status !== "approved" ? (
            <form action={setOperatorStatus} className="mb-4"><input type="hidden" name="operator" value={id} /><input type="hidden" name="status" value="approved" />
              <button className={btnPrimary}>Approve partner</button><p className="mt-1 text-sm text-muted">{gaps.length ? `The application is missing: ${gaps.map((g) => g.replace("document:", "").replace(/_/g, " ")).join(", ")}. ` : ""}Services whose checks are complete go live straight away.</p></form>
          ) : null}
          {op.status === "applicant" ? <form action={returnApplication} className="mb-4 flex flex-wrap items-end gap-2 border-t border-line pt-3"><input type="hidden" name="operator" value={id} /><label className={`${lab} min-w-52 flex-1`}>What do they need to change?<input name="note" required className={inputCls} /></label><button className="min-h-11 text-sm font-semibold text-racing underline">Send back</button></form> : null}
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
          <div className="mt-4 space-y-1 border-t border-line pt-3 text-sm"><div><b>{op.contact_name ?? profile.full_name}</b>, {op.contact_email ?? profile.email}{op.contact_phone ?? profile.phone ? `, ${op.contact_phone ?? profile.phone}` : ""}</div><div>{[op.legal_form?.replace(/_/g, " "), op.company_number ? `company ${op.company_number}` : null, op.vat_number ? `VAT ${op.vat_number}` : null].filter(Boolean).join(", ")}</div><div>{[op.address_line1, op.address_line2, op.town, op.home_postcode].filter(Boolean).join(", ")}</div>{op.years_experience !== null ? <div>{op.years_experience} years of experience</div> : null}{op.website ? <div><a className="underline" href={op.website} target="_blank" rel="noopener noreferrer nofollow">{op.website}</a></div> : null}{op.description ? <p className="pt-2">{op.description}</p> : null}<div className="pt-2">Covers: {partnerAreas.map((a) => a.code).join(", ") || "no postcodes listed"}{op.radius_miles ? `, plus ${op.radius_miles} miles from ${op.home_postcode}` : ""}</div>{coverage.length ? <div>Bin rounds: {coverage.map((c) => (c.service_areas as unknown as { sector: string } | null)?.sector).join(", ")}</div> : null}<div>Takes up to {op.max_jobs_per_day} jobs a day{op.max_jobs_per_week ? `, ${op.max_jobs_per_week} a week` : ""}. {op.accepting_work ? "" : "Paused new requests."}</div></div>
        </Panel>
      </div>
      <div className="grid items-start gap-5 2xl:grid-cols-[1.8fr_1fr]">
        <Panel title="Services">
          <Table head={["Service", "Price", "Takes", "Status", ""]} empty="No services chosen.">
            {offered.map((x) => <tr key={x.id}><td className={td}>{x.p.name}</td><td className={td}>{x.p.pricing_source === "platform" || x.base_price_pence === null ? "ROTA price" : `${formatPence(Number(x.base_price_pence))}${x.p.unit_label && Number(x.unit_price_pence) ? ` + ${formatPence(Number(x.unit_price_pence))} per ${x.p.unit_label}` : ""}`}</td><td className={td}>{[x.accepts_one_off && "one-off", x.accepts_recurring && "regular"].filter(Boolean).join(", ")}{x.active ? "" : " (paused)"}</td><td className={td}><StatusChip status={x.status === "pending" ? "review" : x.status} /></td>
              <td className={td}><form action={setPartnerService} className="flex gap-3"><input type="hidden" name="operator" value={id} /><input type="hidden" name="product" value={x.product_id} />{x.status !== "approved" ? <button name="status" value="approved" className="min-h-11 font-semibold text-racing underline">Approve</button> : null}{x.status !== "rejected" ? <button name="status" value="rejected" className="min-h-11 font-semibold text-error underline">Reject</button> : null}</form></td></tr>)}
          </Table>
        </Panel>
        <Panel title="Commission agreement">
          <form action={setCommission} className="grid gap-3"><input type="hidden" name="operator" value={id} /><input type="hidden" name="back" value={`/admin/operators/${id}`} />
            <label className={lab}>For<select name="product" className={inputCls}><option value="">All their services</option>{offered.map((x) => <option key={x.id} value={x.product_id}>{x.p.name}</option>)}</select></label>
            <span className="grid grid-cols-2 gap-3"><label className={lab}>Rate (%)<input name="percent" inputMode="decimal" className={inputCls} /></label><label className={lab}>From<input name="from" type="date" min={today} defaultValue={today} className={inputCls} /></label></span><label className={lab}>Note<input name="note" className={inputCls} /></label>
            <button className={`${btnPrimary} justify-self-start`}>Save rate</button><p className="text-sm text-muted">Leave the rate blank to end an agreement.</p></form>
          {rules.length ? <ul className="mt-3 divide-y divide-line text-[15px]">{rules.map((r) => <li key={r.id} className="py-2"><b>{r.commission_bps / 100}%</b>, {(r.service_products as unknown as { name: string } | null)?.name ?? "all services"}, from {formatShortDate(r.effective_from)}{r.effective_to ? ` to ${formatShortDate(r.effective_to)}` : ""}</li>)}</ul> : <p className="mt-3 text-[15px] text-muted">None. Service and default rates apply.</p>}
        </Panel>
      </div>
      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="Documents">
          <Table head={["Type", "Uploaded", "Expires", "Status", ""]} empty="No documents uploaded.">
            {docs.map((d) => <tr key={d.id}><td className={td}>{(d.requirement_key ?? d.doc_type).replace(/_/g, " ")}</td><td className={td}>{formatShortDate(d.created_at.slice(0, 10))}</td><td className={td}>{d.expires_on ? formatShortDate(d.expires_on) : "–"}</td><td className={td}><StatusChip status={d.status} /></td><td className={td}>{docUrl.get(d.storage_path) ? <a className="font-semibold text-racing underline" href={docUrl.get(d.storage_path)!} target="_blank" rel="noopener">View</a> : null}</td></tr>)}
          </Table>
        </Panel>
        <Panel title="Payouts">
          <p className="text-sm">{account ? (account.payouts_enabled ? `Stripe account connected${account.bank_last4 ? `, bank ••${account.bank_last4}` : ""}.` : `Stripe onboarding incomplete${account.requirements_due.length ? `: ${account.requirements_due.length} items due` : ""}.`) : "Not set up. The partner starts this under Me in their app."}</p>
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
