import { OpBar } from "@/components/operator/bar";
import { Panel } from "@/components/operator/cards";
import { BusinessForm } from "@/components/operator/partner-forms";
import { requireRole } from "@/lib/auth/session";
import { getPartnerSetup } from "@/lib/services/partner";

export const metadata = { title: "Business details" };
export const dynamic = "force-dynamic";

export default async function BusinessPage() {
  const user = await requireRole("operator", "/operator/business");
  const { op } = await getPartnerSetup(user.id);
  return <><OpBar back={{ href: "/operator/profile", label: "Me" }} title="Business details" /><div className="p-4"><Panel><BusinessForm b={op ?? {}} locked={op?.status !== "applicant"} /></Panel></div></>;
}
