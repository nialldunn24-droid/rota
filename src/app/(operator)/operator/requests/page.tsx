import Link from "next/link";
import { OpBar } from "@/components/operator/bar";
import { RequestCard } from "@/components/operator/cards";
import { requireRole } from "@/lib/auth/session";
import { getPartnerRequests, getPartnerSetup } from "@/lib/services/partner";

export const metadata = { title: "Requests" };
export const dynamic = "force-dynamic";

export default async function RequestsPage() {
  const user = await requireRole("operator", "/operator/requests");
  const [all, { op }] = await Promise.all([getPartnerRequests(), getPartnerSetup(user.id)]);
  const groups = [["New", all.filter((r) => r.stage === "new")], ["Waiting for the customer to confirm", all.filter((r) => r.stage === "awaiting_customer")], ["Confirmed", all.filter((r) => r.stage === "confirmed")], ["Past", all.filter((r) => ["completed", "cancelled", "closed"].includes(r.stage)).slice(0, 30)]] as const;
  return (
    <>
      <OpBar title="Requests" />
      <div className="flex flex-col gap-6 p-4">
        {op?.status === "approved" && !op.accepting_work ? <p className="rounded-[16px] bg-[#3d3a12] p-4 text-lg text-zest">You&apos;ve paused new requests. <Link className="font-bold underline" href="/operator/coverage">Turn them back on</Link></p> : null}
        {groups.map(([title, list]) => list.length ? <section key={title}><h2 className="mb-2 text-lg font-bold">{title}</h2><ul className="flex flex-col gap-2.5">{list.map((r) => <li key={r.offer_id}><RequestCard r={r} /></li>)}</ul></section> : null)}
        {all.length ? null : <p className="rounded-[20px] bg-racing p-5 text-lg">{op?.status === "approved" ? "No requests yet. We'll email you when a job matches your services, area and days." : "Requests appear here once you're approved."}</p>}
      </div>
    </>
  );
}
