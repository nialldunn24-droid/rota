"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

export type NavItem = { href: string; label: string };

export function AdminNav({ items }: { items: NavItem[] }) {
  const path = usePathname();
  const active = (h: string) => (h === "/admin" ? path === h : path === h || path.startsWith(`${h}/`));
  return (
    <nav aria-label="Admin" className="flex flex-col gap-1">
      {items.map((i) => (
        <Link key={i.href} href={i.href} aria-current={active(i.href) ? "page" : undefined}
          className={cn("flex min-h-11 items-center rounded-[10px] px-3.5 text-[15px] font-medium text-[#C9D8CF] hover:bg-white/5",
            active(i.href) && "bg-zest font-semibold text-racing hover:bg-zest")}>{i.label}</Link>
      ))}
    </nav>
  );
}
