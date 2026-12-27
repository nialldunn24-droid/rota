import Link from "next/link";
import { Logo } from "@/components/shared/brand";
import { buttonVariants } from "@/components/ui/button";
import { MobileNav } from "./mobile-nav";

export const NAV = [
  { href: "/services", label: "Services" },
  { href: "/how-it-works", label: "How it works" },
  { href: "/areas", label: "Coverage" },
  { href: "/faq", label: "Questions" },
  { href: "/partners", label: "Become a partner" },
];

export function SiteHeader({ signedIn }: { signedIn: boolean }) {
  return (
    <header className="wrap flex h-[72px] items-center justify-between md:h-[84px]">
      <Logo />
      <nav aria-label="Main" className="hidden gap-8 text-base font-medium lg:flex">
        {NAV.map((n) => <Link key={n.href} href={n.href} className="hover:text-moss">{n.label}</Link>)}
      </nav>
      <div className="hidden items-center gap-3 lg:flex">
        <Link href={signedIn ? "/account" : "/login"} className="px-3 font-semibold">{signedIn ? "My account" : "Log in"}</Link>
        <Link href="/services" className={buttonVariants()}>Find services</Link>
      </div>
      <MobileNav signedIn={signedIn} items={[...NAV, { href: "/contact", label: "Contact" }]} />
    </header>
  );
}

export function SiteFooter({ email, phone }: { email: string | null; phone: string | null }) {
  return (
    <footer className="bg-racing py-12 text-sm text-[#C9D8CF]">
      <div className="wrap grid gap-8 md:grid-cols-[1.2fr_1fr_1fr_1fr]">
        <div>
          <span className="wordmark text-[28px] text-chalk">rota</span>
          <p className="mt-2 max-w-xs">The marketplace for household services. The work is carried out by independent local businesses.</p>
        </div>
        <nav aria-label="Explore">
          <p className="mb-3 font-semibold text-chalk">Explore</p>
          <ul className="space-y-2">{NAV.map((n) => <li key={n.href}><Link href={n.href} className="inline-flex min-h-8 items-center hover:text-white">{n.label}</Link></li>)}</ul>
        </nav>
        <nav aria-label="Help">
          <p className="mb-3 font-semibold text-chalk">Help</p>
          <ul className="space-y-2">
            <li><Link href="/contact" className="inline-flex min-h-8 items-center hover:text-white">Contact</Link></li>
            <li><Link href="/account" className="inline-flex min-h-8 items-center hover:text-white">My account</Link></li>
            <li><Link href="/pricing" className="inline-flex min-h-8 items-center hover:text-white">Bin cleaning prices</Link></li>
          </ul>
        </nav>
        <div>
          <p className="mb-3 font-semibold text-chalk">Get in touch</p>
          {email ? <p><a href={`mailto:${email}`} className="inline-flex min-h-8 items-center hover:text-white">{email}</a></p> : null}
          {phone ? <p className="mt-1"><a href={`tel:${phone.replace(/\s/g, "")}`} className="inline-flex min-h-8 items-center hover:text-white">{phone}</a></p> : null}
        </div>
      </div>
      <div className="wrap mt-10 flex flex-wrap justify-between gap-4 border-t border-white/15 pt-6">
        <span>© {new Date().getFullYear()} Rota Home Services Ltd</span>
        <span className="flex flex-wrap gap-4">
          <Link href="/legal/terms" className="inline-flex min-h-8 items-center hover:text-white">Terms</Link>
          <Link href="/legal/partner-terms" className="inline-flex min-h-8 items-center hover:text-white">Partner terms</Link>
          <Link href="/legal/privacy" className="inline-flex min-h-8 items-center hover:text-white">Privacy</Link>
          <Link href="/legal/cookies" className="inline-flex min-h-8 items-center hover:text-white">Cookies</Link>
          <Link href="/legal/direct-debit-guarantee" className="inline-flex min-h-8 items-center hover:text-white">Direct Debit Guarantee</Link>
        </span>
      </div>
    </footer>
  );
}
