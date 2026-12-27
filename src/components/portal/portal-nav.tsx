"use client";
import { CalendarCheck, CreditCard, Home, LayoutGrid, LifeBuoy, RefreshCw, User } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

export const PORTAL_NAV = [
  { href: "/account", label: "Overview", icon: LayoutGrid },
  { href: "/account/my-services", label: "My services", short: "Services", also: ["/account/subscription", "/account/services"], icon: RefreshCw },
  { href: "/account/bookings", label: "Bookings", also: ["/account/history"], icon: CalendarCheck },
  { href: "/account/properties", label: "My homes", short: "Homes", icon: Home },
  { href: "/account/payments", label: "Payments", icon: CreditCard },
  { href: "/account/help", label: "Help", icon: LifeBuoy },
  { href: "/account/settings", label: "Profile", icon: User },
];
type Item = { href: string; also?: string[] };
const isActive = (n: Item, path: string) => (n.href === "/account" ? path === n.href : [n.href, ...(n.also ?? [])].some((h) => path === h || path.startsWith(`${h}/`)));

export function PortalSidebar() {
  const path = usePathname();
  return (
    <nav aria-label="Account" className="flex flex-col gap-1">
      {PORTAL_NAV.map((n) => {
        const active = isActive(n, path);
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
  const items = PORTAL_NAV.slice(0, 5);
  return (
    <nav aria-label="Account" className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white pb-[env(safe-area-inset-bottom)] lg:hidden">
      <ul className="grid grid-cols-5">
        {items.map((n) => {
          const active = isActive(n, path);
          return (
            <li key={n.href}>
              <Link href={n.href} aria-current={active ? "page" : undefined}
                className={cn("flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs font-semibold", active ? "text-racing" : "text-muted")}>
                <n.icon className={cn("size-5", active && "text-moss")} aria-hidden />{n.short ?? n.label.split(" ")[0]}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
