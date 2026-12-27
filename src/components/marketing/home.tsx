import Image from "next/image";
import Link from "next/link";
import { CalendarCheck, ClipboardCheck, PoundSterling, RefreshCw, ShieldCheck, Zap } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import type { CatalogueCategory, CatalogueService } from "@/lib/services/catalogue";
import { PostcodeForm } from "./postcode-form";
import { CategoryIcon, ServiceCard } from "./service-card";

const h2 = "text-[34px] font-extrabold leading-tight text-racing md:text-5xl";

export function HomeHero({ regions }: { regions: string[] }) {
  return (
    <section className="wrap grid items-center gap-10 pb-16 pt-6 md:pt-10 lg:grid-cols-[1.1fr_1fr] lg:gap-14 lg:pb-20">
      <div className="flex flex-col gap-6">
        {regions.length ? <p className="kicker !text-moss">Starting in the North East</p> : null}
        <h1 className="text-[52px] font-extrabold leading-[0.96] text-racing sm:text-[72px] lg:text-[88px]">Your home, taken care of.</h1>
        <p className="max-w-[540px] text-lg leading-normal md:text-xl">From regular bin cleaning to garden maintenance and home cleaning, organise all your household errands in one place. Book trusted local businesses through ROTA.</p>
        <PostcodeForm />
        <Link href="/partners" className="inline-flex min-h-12 items-center self-start font-semibold text-racing underline underline-offset-4">Become a ROTA partner</Link>
      </div>
      <div className="relative h-[340px] overflow-hidden rounded-[32px] bg-racing md:h-[520px]" aria-hidden>
        <div className="absolute -right-[70px] -top-[70px] size-[280px] rounded-full border-[46px] border-zest" />
        <svg viewBox="0 0 520 400" className="absolute inset-x-0 bottom-0 w-full" preserveAspectRatio="xMidYMax meet">
          <rect y="356" width="520" height="44" fill="#2F6B4F" />
          <path d="M260 96 430 210H90z" fill="#F6F3EA" /><rect x="116" y="210" width="288" height="150" fill="#E7F0EA" />
          <path d="M260 124 380 206H140z" fill="#E9E5D8" />
          <rect x="148" y="238" width="62" height="58" rx="5" fill="#2F6B4F" /><path d="M179 238v58M148 267h62" stroke="#F6F3EA" strokeWidth="5" />
          <rect x="310" y="238" width="62" height="58" rx="5" fill="#2F6B4F" /><path d="M341 238v58M310 267h62" stroke="#F6F3EA" strokeWidth="5" />
          <rect x="232" y="250" width="56" height="110" rx="5" fill="#E4F05A" /><circle cx="276" cy="308" r="4" fill="#0E3B2E" />
          <rect x="428" y="286" width="52" height="11" rx="4" fill="#0A2D23" /><path d="M432 297h44l-4 63h-36z" fill="#4a7fa3" />
          <rect x="24" y="306" width="78" height="54" rx="22" fill="#3E8262" /><circle cx="46" cy="322" r="5" fill="#E4F05A" /><circle cx="78" cy="334" r="5" fill="#E4F05A" />
        </svg>
      </div>
    </section>
  );
}

export function PopularServices({ services }: { services: CatalogueService[] }) {
  return (
    <section className="bg-white py-16 md:py-20">
      <div className="wrap">
        <div className="flex flex-wrap items-end justify-between gap-4"><h2 className={h2}>Popular jobs</h2><Link href="/services" className="inline-flex min-h-11 items-center font-semibold text-racing underline">See every service</Link></div>
        <p className="mt-2 max-w-xl text-muted">Coverage depends on your postcode. Check yours to see what you can book.</p>
        <ul className="mt-8 grid grid-cols-2 gap-3 md:gap-5 lg:grid-cols-4">{services.slice(0, 8).map((s) => <li key={s.id}><ServiceCard s={s} /></li>)}</ul>
      </div>
    </section>
  );
}

export function BrowseAll({ categories }: { categories: CatalogueCategory[] }) {
  return (
    <section className="wrap py-16 md:py-20">
      <h2 className={h2}>Everything, by room and season</h2>
      <ul className="mt-8 divide-y divide-line border-y border-line">
        {categories.map((c) => (
          <li key={c.id}>
            <Link href={`/services?category=${c.slug}`} className="group grid items-center gap-2 py-6 md:grid-cols-[56px_1fr_1.5fr] md:gap-6">
              <span className="hidden size-14 place-items-center rounded-[16px] bg-mist text-racing group-hover:bg-zest md:grid"><CategoryIcon icon={c.icon} className="size-6" /></span>
              <span className="font-display text-2xl font-bold text-racing group-hover:underline">{c.name}</span>
              <span className="text-[15px] text-muted">{c.services.map((s) => s.name).join(", ")}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function HowItWorks() {
  const steps = [
    ["Tell us the postcode and the job", "We only show services an approved partner covers at your address. A few questions give you a price up front."],
    ["A local partner accepts", "You see which business is doing the work before it goes ahead. Nothing is charged until they accept."],
    ["The job gets done", "Regular jobs repeat by themselves. See visits, partners and payments for every service in one account."],
  ];
  return (
    <section className="bg-racing py-16 text-chalk md:py-20">
      <div className="wrap">
        <h2 className="text-[34px] font-extrabold leading-tight md:text-5xl">Book it once. It&apos;s on the rota.</h2>
        <ol className="mt-10 grid gap-8 md:grid-cols-3">
          {steps.map(([t, d], i) => <li key={t}><span className="font-display text-[56px] font-extrabold leading-none text-zest" aria-hidden>{i + 1}</span><h3 className="mt-3 text-[22px] font-bold">{t}</h3><p className="mt-2 leading-normal text-mist">{d}</p></li>)}
        </ol>
      </div>
    </section>
  );
}

export function WhyRota() {
  const items = [
    [CalendarCheck, "One account", "Bins, windows, garden and cleaning side by side, with one place for dates and receipts."],
    [PoundSterling, "A price before you book", "You approve the exact amount. If it changes, we ask again."],
    [ClipboardCheck, "Checks that fit the job", "We check documents before approving a partner for each service, and stop new work when one expires."],
    [ShieldCheck, "Someone to turn to", "Report a problem and our team follows it up with the partner. Their pay for that visit waits until it's settled."],
  ] as const;
  return (
    <section className="wrap py-16 md:py-20">
      <h2 className={h2}>Why ROTA</h2>
      <ul className="mt-8 grid gap-x-10 gap-y-8 sm:grid-cols-2">{items.map(([I, t, d]) => <li key={t} className="flex gap-4"><span className="grid size-12 shrink-0 place-items-center rounded-full bg-mist text-racing"><I className="size-6" aria-hidden /></span><div><h3 className="text-xl font-bold text-racing">{t}</h3><p className="mt-1 leading-relaxed">{d}</p></div></li>)}</ul>
    </section>
  );
}

export function RegularAndOneOff() {
  return (
    <section className="wrap grid gap-5 pb-16 md:grid-cols-2 md:pb-20">
      <div className="flex flex-col rounded-[28px] bg-zest p-8 text-racing md:p-10">
        <RefreshCw className="size-8" aria-hidden /><h2 className="mt-5 text-[32px] font-extrabold leading-tight md:text-[40px]">On repeat</h2>
        <p className="mt-3 text-[17px]">Bins every four weeks, the lawn every two, a clean each Friday. Each service has its own rhythm, and you can pause, move or cancel any of them without touching the rest.</p>
        <Link href="/services" className={buttonVariants({ className: "mt-6 self-start" })}>Set up a regular service</Link>
      </div>
      <div className="flex flex-col rounded-[28px] border-2 border-racing bg-white p-8 md:p-10">
        <Zap className="size-8 text-moss" aria-hidden /><h2 className="mt-5 text-[32px] font-extrabold leading-tight text-racing md:text-[40px]">Just the once</h2>
        <p className="mt-3 text-[17px]">Gutters before winter, the oven before guests, the wardrobe still in its box. Pick a date, answer a few questions and a partner takes it from there.</p>
        <Link href="/services" className={buttonVariants({ variant: "secondary", className: "mt-6 self-start" })}>Book a one-off job</Link>
      </div>
    </section>
  );
}

export function LocalPartners({ regions }: { regions: string[] }) {
  return (
    <section className="bg-white py-16 md:py-20">
      <div className="wrap grid items-center gap-10 lg:grid-cols-[1fr_1.1fr]">
        <div className="relative aspect-[4/3] overflow-hidden rounded-[28px]"><Image src="/services/repairs.svg" alt="" fill unoptimized className="object-cover" sizes="(min-width: 1024px) 560px, 100vw" /></div>
        <div>
          <h2 className={h2}>Done by local, independent businesses</h2>
          <p className="mt-4 text-lg">ROTA doesn&apos;t send its own staff. Sole traders and small firms near you do the work, set their own days and keep most of what you pay.</p>
          <p className="mt-3 text-lg">We&apos;re opening across {regions.join(", ").replace(/, ([^,]*)$/, " and $1")}, one partner at a time.</p>
          <Link href="/areas" className="mt-4 inline-flex min-h-11 items-center font-semibold text-racing underline">See coverage</Link>
        </div>
      </div>
    </section>
  );
}

export function PartnerCta() {
  return (
    <section className="wrap py-16 md:py-20">
      <div className="grid items-center gap-6 rounded-[28px] bg-racing p-8 text-chalk md:grid-cols-[1.4fr_auto] md:p-12">
        <div><h2 className="text-[34px] font-extrabold leading-tight md:text-[44px]">Run a local service business?</h2><p className="mt-2 max-w-xl text-lg text-mist">Get requests for the services you choose, in the area you choose. We handle booking, payment and reminders.</p></div>
        <Link href="/partners" className={buttonVariants({ variant: "zest", size: "lg" })}>Become a ROTA partner</Link>
      </div>
    </section>
  );
}
