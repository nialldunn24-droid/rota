import type { Metadata } from "next";
import { AdminMenu, AdminNav, type NavItem } from "@/components/admin/nav";
import { LogoMark } from "@/components/shared/brand";
import { requireRole } from "@/lib/auth/session";

export const metadata: Metadata = { title: { default: "Ops", template: "%s · ROTA ops" }, robots: { index: false } };

const ADMIN: NavItem[] = [
  { href: "/admin", label: "Overview" }, { href: "/admin/bookings", label: "Bookings" }, { href: "/admin/tickets", label: "Cases" }, { href: "/admin/customers", label: "Customers" },
  { href: "/admin/operators", label: "Partners" }, { href: "/admin/services", label: "Services" }, { href: "/admin/coverage", label: "Coverage" }, { href: "/admin/reviews", label: "Reviews" }, { href: "/admin/payments", label: "Finance" },
  { href: "/admin/jobs", label: "Visits", group: "Operations" }, { href: "/admin/subscriptions", label: "Subscriptions" }, { href: "/admin/routes", label: "Bin rounds" }, { href: "/admin/reschedule", label: "Reschedule" }, { href: "/admin/campaigns", label: "Campaigns" }, { href: "/admin/settings", label: "Settings" },
];
const FINANCE: NavItem[] = [{ href: "/admin/payments", label: "Finance" }];

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireRole(["admin", "finance"], "/admin");
  const items = user.roles.includes("admin") ? ADMIN : FINANCE;
  return (
    <div className="flex min-h-dvh flex-col bg-chalk lg:flex-row">
      <header className="sticky top-0 z-30 flex items-center justify-between bg-racing px-4 py-2 lg:hidden"><span className="font-display text-2xl font-extrabold tracking-[-0.045em] text-chalk">rota <span className="font-sans text-xs font-semibold tracking-normal text-[#C9D8CF]">ops</span></span><AdminMenu items={items} /></header>
      <aside className="sticky top-0 hidden h-dvh w-[240px] flex-none flex-col gap-1 overflow-y-auto bg-racing px-4 py-6 lg:flex">
        <div className="mb-5 ml-2 flex items-center gap-2">
          <LogoMark inverted size={32} />
          <span className="font-display text-[26px] font-extrabold tracking-[-0.045em] text-chalk">rota <span className="font-sans text-xs font-semibold tracking-normal text-[#C9D8CF]">ops</span></span>
        </div>
        <AdminNav items={items} />
        <div className="mt-auto space-y-2 px-2 pt-6 text-sm text-[#C9D8CF]">
          <p className="truncate" title={user.email ?? ""}>{user.email}</p>
          <form action="/auth/signout" method="post"><button className="min-h-11 font-semibold text-chalk underline-offset-4 hover:underline">Sign out</button></form>
        </div>
      </aside>
      <main id="main" className="flex min-w-0 flex-1 flex-col gap-5 px-4 py-5 lg:px-9 lg:py-7">{children}</main>
    </div>
  );
}
