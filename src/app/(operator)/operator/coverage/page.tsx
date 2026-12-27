import { OpBar } from "@/components/operator/bar";
import { Panel } from "@/components/operator/cards";
import { AvailabilityForm, CoverageForm } from "@/components/operator/partner-forms";
import { requireRole } from "@/lib/auth/session";
import { getRegions } from "@/lib/services/catalogue";
import { getPartnerSetup } from "@/lib/services/partner";

export const metadata = { title: "Coverage" };
export const dynamic = "force-dynamic";

export default async function CoveragePage() {
  const user = await requireRole("operator", "/operator/coverage");
  const [{ op, areas }, regions] = await Promise.all([getPartnerSetup(user.id), getRegions()]);
  return (
    <><OpBar back={{ href: "/operator/profile", label: "Me" }} title="Coverage and availability" />
      <div className="flex flex-col gap-4 p-4">
        <h2 className="font-display text-xl font-extrabold">Where you work</h2><Panel><CoverageForm codes={areas} radius={op!.radius_miles} base={op!.home_postcode} suggestions={regions.map((r) => ({ name: r.name, districts: r.districts }))} /></Panel>
        <h2 className="mt-2 font-display text-xl font-extrabold">When you work</h2><Panel><AvailabilityForm approved a={{ days: op!.working_days, start: op!.start_time, end: op!.end_time, day: op!.max_jobs_per_day, week: op!.max_jobs_per_week, accepting: op!.accepting_work }} /></Panel>
      </div></>
  );
}
