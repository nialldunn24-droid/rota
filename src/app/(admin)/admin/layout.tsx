import type { Metadata } from "next";
import { AdminNav, type NavItem } from "@/components/admin/nav";
import { LogoMark } from "@/components/shared/brand";
import { requireRole } from "@/lib/auth/session";

export const metadata: Metadata = { title: { default: "Ops", template: "%s · Rota ops" }, robots: { index: false } };

const ADMIN: NavItem[] = [
  { href: "/admin", label: "Overview" }, { href: "/admin/coverage", label: "Coverage" }, { href: "/admin/routes", label: "Routes" },
  { href: "/admin/reschedule", label: "Reschedule" }, { href: "/admin/jobs", label: "Jobs" }, { href: "/admin/customers", label: "Customers" },
  { href: "/admin/subscriptions", label: "Subscriptions" }, { href: "/admin/operators", label: "Operators" }, { href: "/admin/campaigns", label: "Campaigns" },
  { href: "/admin/payments", label: "Finance" }, { href: "/admin/settings", label: "Settings" },
];
const FINANCE: NavItem[] = [{ href: "/admin/payments", label: "Finance" }];

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireRole(["admin", "finance"], "/admin");
  const items = user.roles.includes("admin") ? ADMIN : FINANCE;
  return (
    <div className="flex min-h-dvh bg-chalk">
      <aside className="sticky top-0 flex h-dvh w-[240px] flex-none flex-col gap-1 overflow-y-auto bg-racing px-4 py-6">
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
      <main id="main" className="flex min-w-0 flex-1 flex-col gap-5 px-9 py-7">{children}</main>
    </div>
  );
}
