import { InterestForm } from "./interest-form";

export const metadata = { title: "Clean with Rota" };

export default function OperatorsPage() {
  const points = [
    ["Your own patch", "Dense routes of nearby streets, so you spend your day cleaning, not driving."],
    ["Paid weekly", "Your earnings for each completed clean are paid to your bank every week through Stripe."],
    ["Steady work", "Customers subscribe, so your routes repeat every 4 weeks. We handle bookings, payments and messages."],
    ["Simple app", "Your route, job notes, photo proof and earnings, on your phone. Works offline, too."],
  ];
  return (
    <section className="wrap grid gap-12 pb-20 pt-8 md:pt-14 lg:grid-cols-[1.2fr_1fr]">
      <div>
        <span className="kicker !text-moss">Clean with Rota</span>
        <h1 className="mt-3 text-[44px] font-extrabold leading-none text-racing md:text-[68px]">Build a round on your doorstep.</h1>
        <div className="mt-10 grid gap-6 sm:grid-cols-2">
          {points.map(([t, d]) => <div key={t}><h2 className="text-xl font-bold text-racing">{t}</h2><p className="mt-1.5 leading-relaxed">{d}</p></div>)}
        </div>
        <p className="mt-8 text-[15px] text-muted">Every cleaner is ID-checked and must hold public liability insurance before their first route.</p>
      </div>
      <div className="rounded-[22px] border border-line bg-white p-6 md:p-8">
        <h2 className="text-2xl font-extrabold text-racing">Register your interest</h2>
        <p className="mb-5 mt-1 text-muted">Tell us where you&apos;d like to work. We&apos;ll be in touch when a route opens near you.</p>
        <InterestForm />
      </div>
    </section>
  );
}
