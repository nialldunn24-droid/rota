import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { formatPence } from "@/lib/domain/money";
import { getOneOffServices, getPublicPolicies, getStandardPricing } from "@/lib/services/public-content";

export const metadata = { title: "Services" };
export const revalidate = 300;

export default async function ServicesPage() {
  const [price, oneOffs, p] = await Promise.all([getStandardPricing(), getOneOffServices(), getPublicPolicies()]);
  return (
    <section className="wrap pb-20 pt-8 md:pt-14">
      <span className="kicker !text-moss">Services</span>
      <h1 className="mt-3 max-w-3xl text-[44px] font-extrabold leading-none text-racing md:text-[68px]">Outside jobs, handled.</h1>
      <div className="mt-10 grid gap-6 md:grid-cols-3">
        <article className="rounded-[20px] border-2 border-racing bg-white p-7">
          <span className="kicker">Subscription</span>
          <h2 className="mt-2 text-2xl font-bold text-racing">Wheelie bin cleaning</h2>
          <p className="mt-2 leading-relaxed">Every {p.intervalWeeks} weeks, inside and out, with a photo after every clean.</p>
          <p className="mt-4 font-display text-4xl font-extrabold text-racing">from {formatPence(price.one, { compact: true })}<span className="font-sans text-base font-medium text-muted"> /month</span></p>
          <Link href="/book" className={buttonVariants({ className: "mt-6" })}>Check availability</Link>
        </article>
        {oneOffs.map((s) => (
          <article key={s.id} className="rounded-[20px] border border-line bg-white p-7">
            <span className="kicker">One-off · for members</span>
            <h2 className="mt-2 text-2xl font-bold text-racing">{s.name}</h2>
            {s.description ? <p className="mt-2 leading-relaxed">{s.description}</p> : null}
            {s.fromPence ? <p className="mt-4 font-display text-4xl font-extrabold text-racing">from {formatPence(s.fromPence, { compact: true })}</p> : null}
            <p className="mt-4 text-[15px] text-muted">Add it from your account. You see the price first, and nothing is booked until you approve it.</p>
          </article>
        ))}
      </div>
    </section>
  );
}
