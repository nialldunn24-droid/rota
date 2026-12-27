import { OpBar } from "@/components/operator/bar";
import { DocumentRow } from "@/components/operator/partner-forms";
import { requireRole } from "@/lib/auth/session";
import { getPartnerSetup } from "@/lib/services/partner";

export const metadata = { title: "Documents" };
export const dynamic = "force-dynamic";

export default async function DocumentsPage() {
  const user = await requireRole("operator", "/operator/documents");
  const { checks } = await getPartnerSetup(user.id);
  return <><OpBar back={{ href: "/operator/profile", label: "Me" }} title="Documents" /><div className="flex flex-col gap-3 p-4"><p className="text-[17px]">Only you and ROTA&apos;s reviewers can open these. If one runs out, requests that need it stop until you replace it.</p><ul className="flex flex-col gap-3 text-ink">{checks.map((c) => <DocumentRow key={c.key} c={c} />)}</ul></div></>;
}
