import { PostcodeForm } from "@/components/marketing/postcode-form";
import { getCoveredDistricts, getRegions } from "@/lib/services/catalogue";
import { cn } from "@/lib/utils";

export const metadata = { title: "Where we are" };
export const revalidate = 300;

export default async function AreasPage() {
  const [regions, covered] = await Promise.all([getRegions(), getCoveredDistricts()]);
  return (
    <section className="wrap pb-20 pt-8 md:pt-14">
      <h1 className="max-w-3xl text-[44px] font-extrabold leading-none text-racing md:text-[68px]">Where we are</h1>
      <p className="mt-5 max-w-2xl text-lg">We&apos;re starting in the North East and opening more of the UK as local partners join. A highlighted district has at least one approved partner. Your postcode shows exactly which services.</p>
      <PostcodeForm id="areas-postcode" className="mt-8" />
      <ul className="mt-12 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
        {regions.map((r) => (
          <li key={r.slug} className="rounded-[20px] border border-line bg-white p-6">
            <h2 className="text-2xl font-bold text-racing">{r.name}</h2>
            <ul className="mt-4 flex flex-wrap gap-2">{r.districts.map((d) => <li key={d} className={cn("rounded-full px-3 py-1.5 text-sm font-semibold", covered.has(d) ? "bg-mist text-racing" : "border border-dashed border-line-strong text-muted")}>{d}<span className="sr-only">{covered.has(d) ? ", partner available" : ", no partner yet"}</span></li>)}</ul>
          </li>
        ))}
      </ul>
    </section>
  );
}
