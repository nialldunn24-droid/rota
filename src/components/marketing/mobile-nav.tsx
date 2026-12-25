"use client";
import { Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { buttonVariants } from "@/components/ui/button";

const NAV = [
  { href: "/how-it-works", label: "How it works" }, { href: "/pricing", label: "Pricing" }, { href: "/services", label: "Services" },
  { href: "/areas", label: "Coverage" }, { href: "/faq", label: "FAQ" }, { href: "/contact", label: "Contact" },
];

export function MobileNav({ signedIn }: { signedIn: boolean }) {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  // Close the menu after navigating (state derived from the path, no effect needed).
  const [lastPath, setLastPath] = useState(path);
  if (path !== lastPath) { setLastPath(path); setOpen(false); }
  return (
    <div className="lg:hidden">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls="mobile-menu"
        className="grid size-12 place-items-center rounded-full hover:bg-mist" aria-label={open ? "Close menu" : "Open menu"}>
        {open ? <X /> : <Menu />}
      </button>
      {open ? (
        <div id="mobile-menu" className="fixed inset-x-0 top-[72px] bottom-0 z-30 overflow-y-auto bg-chalk px-5 pb-8">
          <nav aria-label="Main" className="flex flex-col border-t border-line">
            {NAV.map((n) => <Link key={n.href} href={n.href} className="flex min-h-14 items-center border-b border-line text-lg font-semibold">{n.label}</Link>)}
            <Link href={signedIn ? "/account" : "/login"} className="flex min-h-14 items-center border-b border-line text-lg font-semibold">{signedIn ? "My account" : "Log in"}</Link>
          </nav>
          <Link href="/book" className={buttonVariants({ size: "lg", className: "mt-6 w-full" })}>Check availability</Link>
        </div>
      ) : null}
    </div>
  );
}
