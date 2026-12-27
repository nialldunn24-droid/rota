import Link from "next/link";
import { CircleUser, LifeBuoy } from "lucide-react";
import { Logo } from "@/components/shared/brand";
import { PortalSidebar, PortalTabs } from "@/components/portal/portal-nav";
import { requireUser } from "@/lib/auth/session";
import { getCustomerHome } from "@/lib/services/portal";

export const dynamic = "force-dynamic";

export default async function AccountLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser("/account");
  const home = await getCustomerHome(user.id);
  return (
    <div className="min-h-dvh bg-chalk">
      <div className="mx-auto grid max-w-[1280px] lg:grid-cols-[260px_1fr]">
        <aside className="sticky top-0 hidden h-dvh flex-col justify-between border-r border-line px-5 py-7 lg:flex">
          <div className="flex flex-col gap-8"><Logo size={34} /><PortalSidebar /></div>
          <div className="space-y-3 text-[15px]">
            <p className="font-semibold">Need help?</p>
            {home.settings.support_email ? <a href={`mailto:${home.settings.support_email}`} className="block text-moss underline">{home.settings.support_email}</a> : null}
            <form action="/auth/signout" method="post"><button className="min-h-10 font-semibold text-muted underline">Log out</button></form>
          </div>
        </aside>
        <div className="min-w-0 pb-24 lg:pb-12">
          <header className="flex h-16 items-center justify-between px-5 lg:hidden">
            <Logo size={30} />
            <span className="flex"><Link href="/account/help" className="grid size-12 place-items-center rounded-full hover:bg-mist" aria-label="Help"><LifeBuoy /></Link><Link href="/account/settings" className="grid size-12 place-items-center rounded-full hover:bg-mist" aria-label="Profile"><CircleUser /></Link></span>
          </header>
          <main id="main" className="px-5 pt-2 lg:px-10 lg:pt-10">{children}</main>
        </div>
      </div>
      <PortalTabs />
    </div>
  );
}
