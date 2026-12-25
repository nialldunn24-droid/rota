import { Flash, PageHead, Panel } from "@/components/admin/ui";
import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";
import { CampaignForm } from "../form";

export const metadata = { title: "New campaign" };
export const dynamic = "force-dynamic";

export default async function NewCampaignPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  await requireRole("admin", "/admin/campaigns/new");
  const sp = await searchParams;
  const db = await createClient();
  const [products, routes] = await Promise.all([
    must(db.from("service_products").select("id,name").eq("active", true).eq("kind", "one_off").order("name")),
    must(db.from("route_templates").select("id,name").eq("active", true).order("name")),
  ]);
  return (
    <>
      <PageHead kicker="Marketing" title="New campaign" />
      <Flash error={sp.error} />
      <Panel><CampaignForm products={products} routes={routes} /></Panel>
      <p className="text-sm text-muted">Save the draft to see the estimated audience, who is excluded and why, and a preview of the message.</p>
    </>
  );
}
