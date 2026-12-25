import Link from "next/link";
import { Flash, PageHead, Panel, Table, btnPrimary, td } from "@/components/admin/ui";
import { StatusChip } from "@/components/ui/chip";
import { requireRole } from "@/lib/auth/session";
import { addDays, ukToday } from "@/lib/domain/dates";
import { formatPence } from "@/lib/domain/money";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { campaignStats } from "./data";

export const metadata = { title: "Campaigns" };
export const dynamic = "force-dynamic";

const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : "–");

export default async function CampaignsPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  await requireRole("admin", "/admin/campaigns");
  const sp = await searchParams;
  const db = await createClient();
  const campaigns = await must(db.from("campaigns").select("id,name,status,channel,scheduled_at,sent_at,created_at, service_products(name)").order("created_at", { ascending: false }).limit(100));
  const stats = await campaignStats(db, campaigns.map((c) => c.id));

  // Orders per day for the most recent launched campaign with an offer.
  const featured = campaigns.find((c) => c.status !== "draft" && c.service_products);
  const days = Array.from({ length: 14 }, (_, i) => addDays(ukToday(), i - 13));
  const conv = featured ? await must(db.from("campaign_conversions").select("created_at").eq("campaign_id", featured.id).gte("created_at", `${days[0]}T00:00:00Z`)) : [];
  const perDay = days.map((d) => conv.filter((c) => c.created_at.slice(0, 10) === d).length);
  const max = Math.max(1, ...perDay);

  return (
    <>
      <PageHead kicker="Marketing" title="Campaigns" actions={<Link href="/admin/campaigns/new" className={btnPrimary}>New campaign</Link>} />
      <Flash ok={sp.ok} error={sp.error} />
      <Panel title="Performance">
        <p className="-mt-2 mb-3 text-sm text-muted">Only customers who opted in to offers are messaged. Opens are not tracked (no tracking pixels); clicks count the first tap on each offer link.</p>
        <Table head={["Campaign", "Status", "Audience", "Delivered", "Clicked", "Orders", "Revenue"]} empty="No campaigns yet. Start with New campaign.">
          {campaigns.map((c) => {
            const s = stats.get(c.id)!;
            const draft = c.status === "draft";
            return (
              <tr key={c.id}>
                <td className={td}><Link href={`/admin/campaigns/${c.id}`} className="font-semibold text-racing hover:underline">{c.name}</Link><span className="block text-xs text-muted">{c.channel === "sms" ? "SMS" : "Email"}{c.service_products ? ` · ${(c.service_products as unknown as { name: string }).name}` : ""}</span></td>
                <td className={td}><StatusChip status={c.status} /></td>
                <td className={td}>{draft ? <span className="text-muted">Estimated on open</span> : s.audience.toLocaleString("en-GB")}</td>
                <td className={td}>{draft ? "n/a" : pct(s.delivered, s.messages)}</td>
                <td className={td}>{draft ? "n/a" : pct(s.clicked, s.messages)}</td>
                <td className={td}>{draft ? "n/a" : s.orders}</td>
                <td className={td}>{draft ? "n/a" : formatPence(s.revenue)}</td>
              </tr>
            );
          })}
        </Table>
      </Panel>
      {featured ? (
        <Panel title={`Orders per day: ${featured.name}`}>
          <svg viewBox="0 0 560 140" className="h-40 w-full" role="img" aria-label={`Orders per day over the last 14 days, total ${perDay.reduce((a, b) => a + b, 0)}`}>
            {perDay.map((n, i) => {
              const h = (n / max) * 100;
              return (
                <g key={days[i]}>
                  <rect x={i * 40 + 6} y={110 - h} width={28} height={Math.max(h, 1)} rx={4} fill={n ? "#2F6B4F" : "#DAD6C8"} />
                  {n ? <text x={i * 40 + 20} y={104 - h} textAnchor="middle" fontSize="11" fill="#14201B">{n}</text> : null}
                  <text x={i * 40 + 20} y={130} textAnchor="middle" fontSize="10" fill="#5B6B63">{Number(days[i]!.slice(8))}</text>
                </g>
              );
            })}
          </svg>
        </Panel>
      ) : null}
    </>
  );
}
