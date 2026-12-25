"use client";
import { CalendarCheck, CreditCard, Home, LayoutGrid, Sparkles, User } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

export const PORTAL_NAV = [
  { href: "/account", label: "Overview", icon: LayoutGrid },
  { href: "/account/history", label: "Cleans", icon: CalendarCheck },
  { href: "/account/services", label: "Add services", icon: Sparkles },
  { href: "/account/payments", label: "Payments and invoices", short: "Payments", icon: CreditCard },
  { href: "/account/subscription", label: "My property", short: "Property", icon: Home },
  { href: "/account/settings", label: "Profile", icon: User },
];

export function PortalSidebar() {
  const path = usePathname();
  return (
    <nav aria-label="Account" className="flex flex-col gap-1">
      {PORTAL_NAV.map((n) => {
        const active = n.href === "/account" ? path === n.href : path.startsWith(n.href);
        return (
          <Link key={n.href} href={n.href} aria-current={active ? "page" : undefined}
            className={cn("flex min-h-12 items-center gap-3 rounded-full px-4 font-semibold", active ? "bg-racing text-white" : "text-ink hover:bg-mist")}>
            <n.icon className="size-5" aria-hidden />{n.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** Mobile: bottom tab bar with 56px targets (approved portal pattern). */
export function PortalTabs() {
  const path = usePathname();
  const items = PORTAL_NAV.filter((n) => n.href !== "/account/settings");
  return (
    <nav aria-label="Account" className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white pb-[env(safe-area-inset-bottom)] lg:hidden">
      <ul className="grid grid-cols-5">
        {items.map((n) => {
          const active = n.href === "/account" ? path === n.href : path.startsWith(n.href);
          return (
            <li key={n.href}>
              <Link href={n.href} aria-current={active ? "page" : undefined}
                className={cn("flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold", active ? "text-racing" : "text-muted")}>
                <n.icon className={cn("size-5", active && "text-moss")} aria-hidden />{n.short ?? n.label.split(" ")[0]}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
