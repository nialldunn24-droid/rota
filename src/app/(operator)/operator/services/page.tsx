import { OpBar } from "@/components/operator/bar";
import { Panel } from "@/components/operator/cards";
import { ServicesEditor } from "@/components/operator/partner-forms";
import { serviceGroups } from "@/components/operator/service-groups";
import { requireRole } from "@/lib/auth/session";
import { getPartnerSetup } from "@/lib/services/partner";

export const metadata = { title: "Services" };
export const dynamic = "force-dynamic";

export default async function ServicesPage() {
  const user = await requireRole("operator", "/operator/services");
  const s = await getPartnerSetup(user.id);
  return <><OpBar back={{ href: "/operator/profile", label: "Me" }} title="Services and prices" /><div className="flex flex-col gap-3 p-4"><p className="text-[17px]">New services are checked before you get requests for them. Price changes apply to new bookings only.</p><Panel><ServicesEditor groups={serviceGroups(s)} /></Panel></div></>;
}
