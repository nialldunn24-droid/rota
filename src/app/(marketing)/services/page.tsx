import type { Metadata } from "next";
import Link from "next/link";
import { after } from "next/server";
import { NotifyForm } from "@/components/marketing/notify-form";
import { PostcodeForm } from "@/components/marketing/postcode-form";
import { CategoryIcon, ServiceCard } from "@/components/marketing/service-card";
import { Notice } from "@/components/ui/card";
import { getCatalogue, recordDemand, servicesAt } from "@/lib/services/catalogue";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Find services", description: "Enter your postcode to see which household services local ROTA partners cover." };

export default async function ServicesPage({ searchParams }: { searchParams: Promise<{ postcode?: string; category?: string; search?: string }> }) {
  const sp = await searchParams;
  const [catalogue, at] = await Promise.all([getCatalogue(), sp.postcode ? servicesAt(sp.postcode) : null]);
  const pc = at?.ok ? at.postcode : undefined;
  if (at?.ok && sp.search) after(() => recordDemand(at.postcode, null, at.services.size > 0));
  const chosen = catalogue.find((c) => c.slug === sp.category);
  const shown = chosen ? [chosen] : catalogue;
  const all = shown.flatMap((c) => c.services);
  const missing = at?.ok ? all.filter((s) => !at.services.has(s.id)) : [];
  const q = (category?: string) => { const p = new URLSearchParams(); if (pc) p.set("postcode", pc); if (category) p.set("category", category); const s = p.toString(); return `/services${s ? `?${s}` : ""}`; };
  return (
    <section className="wrap pb-20 pt-8 md:pt-12">
      <h1 className="max-w-3xl text-[40px] font-extrabold leading-none text-racing md:text-[60px]">{at?.ok ? (at.services.size ? `Services at ${pc}` : `Not at ${pc} yet`) : "What needs doing?"}</h1>
      <p className="mt-4 max-w-2xl text-lg">{at?.ok
        ? at.services.size ? "Each of these has an approved local partner covering your postcode today." : "No partner covers your postcode right now. Tell us what you need and we'll let you know."
        : "Enter your postcode and we'll show what local partners cover at your home."}</p>
      <PostcodeForm id="services-postcode" className="mt-6" defaultValue={pc ?? sp.postcode} />
      {at && !at.ok ? <Notice tone="error" className="mt-4 max-w-[520px]">{at.reason === "invalid" ? "Enter a full UK postcode, like DH1 4EL." : "We can't find that postcode. Check it and try again."}</Notice> : null}

      <nav aria-label="Categories" className="-mx-5 mt-8 flex gap-2 overflow-x-auto px-5 pb-1 md:mx-0 md:flex-wrap md:px-0">
        {[{ slug: "", name: "All", icon: "" }, ...catalogue].map((c) => {
          const active = (chosen?.slug ?? "") === c.slug;
          return <Link key={c.slug} href={q(c.slug)} prefetch={false} aria-current={active ? "page" : undefined} className={cn("inline-flex min-h-12 shrink-0 items-center gap-2 rounded-full border px-5 font-semibold", active ? "border-racing bg-racing text-white" : "border-line bg-white hover:border-racing")}>{c.icon ? <CategoryIcon icon={c.icon} className="size-4" /> : null}{c.name}</Link>;
        })}
      </nav>

      {shown.map((c) => {
        const list = at?.ok ? c.services.filter((s) => at.services.has(s.id)) : c.services;
        if (!list.length) return null;
        return (
          <section key={c.id} className="mt-12" aria-labelledby={`cat-${c.slug}`}>
            <h2 id={`cat-${c.slug}`} className="text-[28px] font-extrabold text-racing md:text-[34px]">{c.name}</h2>
            {c.description ? <p className="mt-1 text-muted">{c.description}</p> : null}
            <ul className="mt-5 grid grid-cols-2 gap-3 md:gap-5 lg:grid-cols-4">{list.map((s) => <li key={s.id}><ServiceCard s={s} postcode={pc} availability={at?.ok ? at.services.get(s.id) : undefined} /></li>)}</ul>
          </section>
        );
      })}

      {missing.length ? (
        <section className="mt-16 grid gap-8 rounded-[22px] border border-line bg-white p-6 md:grid-cols-[1.2fr_1fr] md:p-10" aria-labelledby="missing">
          <div>
            <h2 id="missing" className="text-[28px] font-extrabold text-racing">Not in {at?.ok ? at.district : ""} yet</h2>
            <p className="mt-1 text-muted">No partner covers these at your postcode, so they can&apos;t be booked.</p>
            <ul className="mt-4 flex flex-wrap gap-2">{missing.map((s) => <li key={s.id}><Link prefetch={false} href={`/services/${s.slug}?postcode=${encodeURIComponent(pc!)}`} className="inline-flex min-h-11 items-center rounded-full border border-dashed border-muted px-4 text-[15px] font-medium text-muted hover:border-racing hover:text-racing">{s.name}</Link></li>)}</ul>
          </div>
          <NotifyForm postcode={pc!} services={missing.map((s) => ({ slug: s.slug, name: s.name }))} />
        </section>
      ) : null}
    </section>
  );
}
