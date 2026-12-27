import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Check, X } from "lucide-react";
import { after } from "next/server";
import { NotifyForm } from "@/components/marketing/notify-form";
import { PostcodeForm } from "@/components/marketing/postcode-form";
import { Reviews } from "@/components/marketing/reviews";
import { ServiceImage } from "@/components/marketing/service-card";
import { buttonVariants } from "@/components/ui/button";
import { Notice } from "@/components/ui/card";
import { formatPence } from "@/lib/domain/money";
import { pricePer } from "@/lib/domain/services";
import { getReviews, getService, recordDemand, servicesAt } from "@/lib/services/catalogue";

type P = { params: Promise<{ slug: string }>; searchParams: Promise<{ postcode?: string; search?: string }> };

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const s = await getService((await params).slug);
  return s ? { title: s.name, description: s.description ?? s.short_description ?? undefined } : {};
}

export default async function ServicePage({ params, searchParams }: P) {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  const s = await getService(slug);
  if (!s) notFound();
  const [at, reviews] = await Promise.all([sp.postcode ? servicesAt(sp.postcode) : null, getReviews(s.id, 3)]);
  const here = at?.ok ? at.services.get(s.id) ?? null : null;
  if (at?.ok && sp.search) after(() => recordDemand(at.postcode, s.slug, Boolean(here)));
  const pc = at?.ok ? encodeURIComponent(at.postcode) : "";
  const round = here?.mode === "route";
  return (
    <div className="wrap pb-20 pt-6 md:pt-10">
      <nav aria-label="Breadcrumb" className="mb-5 text-[15px]"><Link className="inline-flex min-h-11 items-center font-semibold text-moss underline" href={`/services${at?.ok ? `?postcode=${pc}` : ""}`}>All services</Link> <span className="text-muted">/ {s.category.name}</span></nav>
      <div className="grid gap-8 lg:grid-cols-[1.25fr_1fr] lg:gap-12">
        <div>
          <h1 className="text-[40px] font-extrabold leading-none text-racing md:text-[60px]">{s.name}</h1>
          <p className="mt-4 max-w-2xl text-lg">{s.description ?? s.short_description}</p>
          <ServiceImage src={s.image_url} priority className="mt-6 max-h-[340px] w-full rounded-[22px]" />
          <div className="mt-8 grid gap-6 sm:grid-cols-2">
            {s.includes.length ? <div><h2 className="text-xl font-bold text-racing">What&apos;s included</h2><ul className="mt-3 space-y-2">{s.includes.map((t) => <li key={t} className="flex gap-2"><Check className="mt-0.5 size-5 shrink-0 text-moss" aria-hidden />{t}</li>)}</ul></div> : null}
            {s.excludes.length ? <div><h2 className="text-xl font-bold text-racing">Not included</h2><ul className="mt-3 space-y-2">{s.excludes.map((t) => <li key={t} className="flex gap-2 text-ink/80"><X className="mt-0.5 size-5 shrink-0 text-muted" aria-hidden />{t}</li>)}</ul></div> : null}
          </div>
          <section className="mt-10 rounded-[20px] bg-mist p-6" aria-labelledby="who">
            <h2 id="who" className="text-xl font-bold text-racing">Who does the work</h2>
            <p className="mt-2">An independent local business, not ROTA staff. You&apos;ll see their name before the work goes ahead, and they are responsible for doing it properly. ROTA handles the booking and payment, and steps in if something goes wrong.</p>
            {s.checks.length ? <p className="mt-3">Before we approve a partner for this service, we check: {s.checks.map((c) => c.charAt(0).toLowerCase() + c.slice(1)).join(", ").replace(/, ([^,]*)$/, " and $1")}.</p> : null}
          </section>
        </div>
        <aside className="self-start rounded-[22px] border border-line bg-white p-6 md:p-7 lg:sticky lg:top-6">
          {here ? (
            <>
              <p className="kicker !text-moss">Available at {at?.ok ? at.postcode : ""}</p>
              <p className="mt-2 font-display text-[44px] font-extrabold leading-none text-racing"><span className="font-sans text-base font-medium text-muted">from </span>{formatPence(here.fromPence, { compact: true })}<span className="font-sans text-base font-medium text-muted"> {pricePer(s, here.period, s.booking_type === "recurring")}</span></p>
              <p className="mt-3 text-[15px] text-muted">{round ? "On a regular round near you. Monthly Direct Debit, cancel any time." : s.pricing_source === "partner" ? `${here.partners} ${here.partners === 1 ? "partner covers" : "partners cover"} your postcode. Answer a few questions to see exact prices.` : "Answer a few questions to see your exact price."}</p>
              <Link href={round ? `/book?postcode=${pc}` : `/services/${s.slug}/book?postcode=${pc}`} className={buttonVariants({ size: "lg", variant: "zest", className: "mt-5 w-full" })}>{round ? "Choose your bins" : "Get your price"}</Link>
              <p className="mt-3 text-center text-sm text-muted">Nothing is charged until a partner accepts.</p>
              <Link href={`/services/${s.slug}`} className="mt-2 flex min-h-11 items-center justify-center font-semibold text-racing underline">Use a different postcode</Link>
            </>
          ) : at?.ok ? (
            <>
              <h2 className="text-2xl font-extrabold text-racing">Not at {at.postcode} yet</h2>
              <p className="mb-5 mt-2 text-muted">No approved partner covers {s.name.toLowerCase()} at your postcode.</p>
              <NotifyForm postcode={at.postcode} service={{ slug: s.slug, name: s.name }} />
              <Link href={`/services?postcode=${pc}`} className="mt-3 flex min-h-11 items-center justify-center font-semibold text-racing underline">See what is available</Link>
            </>
          ) : (
            <>
              <h2 className="text-2xl font-extrabold text-racing">Is it available near you?</h2>
              <p className="mb-5 mt-2 text-muted">We&apos;ll check for approved partners and show the price.</p>
              {at ? <Notice tone="error" className="mb-4">{at.reason === "invalid" ? "Enter a full UK postcode, like DH1 4EL." : "We can't find that postcode."}</Notice> : null}
              <PostcodeForm id="service-postcode" action={`/services/${s.slug}`} label="out" defaultValue={sp.postcode} />
            </>
          )}
          {s.frequencies.length && !round ? <div className="mt-6 border-t border-line pt-5"><p className="font-semibold">{s.booking_type === "recurring" ? "Choose from" : "Book once, or"}</p><ul className="mt-2 flex flex-wrap gap-2">{s.frequencies.map((f) => <li key={f.id} className="rounded-full bg-mist px-3 py-1.5 text-sm font-semibold text-racing">{f.label}</li>)}</ul></div> : null}
        </aside>
      </div>
      {reviews.length ? <Reviews reviews={reviews} className="mt-16" /> : null}
    </div>
  );
}
