import Link from "next/link";
import { PlanCards } from "@/components/portal/plan-cards";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/card";
import { requireUser } from "@/lib/auth/session";
import { getPlans } from "@/lib/services/bookings";

export const metadata = { title: "My services" };

export default async function MyServicesPage() {
  const user = await requireUser("/account/my-services");
  const plans = await getPlans(user.id);
  return (
    <div className="flex max-w-[1040px] flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-[36px] font-extrabold text-racing">My services</h1><Link href="/services" className={buttonVariants({ size: "sm", className: "min-h-11" })}>Add a service</Link></div>
      {plans.length ? <PlanCards plans={plans} /> : <EmptyState title="No regular services yet" action={<Link href="/services" className={buttonVariants()}>Find services</Link>}>Set up bins, windows, lawn or cleaning, and manage them all here.</EmptyState>}
      {plans.some((p) => p.kind === "round" && p.status === "active") ? <p className="text-[15px]">On a bin round? You can also <Link className="font-semibold text-racing underline" href="/account/services">add a one-off to your next bin visit</Link>.</p> : null}
    </div>
  );
}
