"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu } from "lucide-react";
import { Fragment, useState } from "react";
import { Modal } from "@/components/ui/modal";
import { cn } from "@/lib/utils";

export type NavItem = { href: string; label: string; group?: string };

export function AdminNav({ items, onPick }: { items: NavItem[]; onPick?: () => void }) {
  const path = usePathname();
  const active = (h: string) => (h === "/admin" ? path === h : path === h || path.startsWith(`${h}/`));
  return (
    <nav aria-label="Admin" className="flex flex-col gap-1">
      {items.map((i) => (
        <Fragment key={i.href}>{i.group ? <p className="mt-4 px-3.5 pb-1 text-sm text-[#C9D8CF]">{i.group}</p> : null}
        <Link href={i.href} onClick={onPick} aria-current={active(i.href) ? "page" : undefined}
          className={cn("flex min-h-11 items-center rounded-[10px] px-3.5 text-[15px] font-medium text-[#C9D8CF] hover:bg-white/5",
            active(i.href) && "bg-zest font-semibold text-racing hover:bg-zest")}>{i.label}</Link></Fragment>
      ))}
    </nav>
  );
}

export function AdminMenu({ items }: { items: NavItem[] }) {
  const [open, setOpen] = useState(false);
  return <><button type="button" onClick={() => setOpen(true)} className="flex min-h-12 items-center gap-2 px-2 font-semibold text-chalk"><Menu aria-hidden />Menu</button>
    <Modal open={open} onOpenChange={setOpen} title="Menu"><div className="rounded-[16px] bg-racing p-3"><AdminNav items={items} onPick={() => setOpen(false)} /></div><form action="/auth/signout" method="post" className="mt-3"><button className="min-h-11 font-semibold underline">Sign out</button></form></Modal></>;
}
