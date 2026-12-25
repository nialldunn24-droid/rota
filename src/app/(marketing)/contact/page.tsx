import Link from "next/link";
import { getSupportContact } from "@/lib/services/public-content";
import { ContactForm } from "./contact-form";

export const metadata = { title: "Contact" };

export default async function ContactPage() {
  const c = await getSupportContact();
  return (
    <section className="wrap grid gap-12 pb-20 pt-8 md:pt-14 lg:grid-cols-[1fr_1.1fr]">
      <div>
        <h1 className="text-[44px] font-extrabold leading-none text-racing md:text-[68px]">Talk to us.</h1>
        <p className="mt-5 text-lg">Questions about a clean, your plan or a payment? Most things can be done in <Link href="/account" className="font-semibold underline">your account</Link>, but we&apos;re happy to help.</p>
        <dl className="mt-8 space-y-4 text-lg">
          {c.email ? <div><dt className="kicker">Email</dt><dd><a href={`mailto:${c.email}`} className="font-semibold text-racing underline">{c.email}</a></dd></div> : null}
          {c.phone ? <div><dt className="kicker">Phone</dt><dd><a href={`tel:${c.phone.replace(/\s/g, "")}`} className="font-semibold text-racing underline">{c.phone}</a></dd></div> : null}
        </dl>
      </div>
      <div className="rounded-[22px] border border-line bg-white p-6 md:p-8"><ContactForm /></div>
    </section>
  );
}
