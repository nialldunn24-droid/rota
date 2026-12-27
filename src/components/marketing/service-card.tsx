import Image from "next/image";
import Link from "next/link";
import { Home, LayoutGrid, Leaf, Sparkles, Wrench, type LucideIcon } from "lucide-react";
import { formatPence } from "@/lib/domain/money";
import { pricePer } from "@/lib/domain/services";
import type { Availability, CatalogueService } from "@/lib/services/catalogue";

const ICONS: Record<string, LucideIcon> = { sparkles: Sparkles, leaf: Leaf, home: Home, wrench: Wrench, grid: LayoutGrid };
export function CategoryIcon({ icon, className }: { icon: string; className?: string }) {
  const I = ICONS[icon] ?? Home;
  return <I className={className} aria-hidden />;
}

const HOW: Record<string, string> = { one_off: "One-off", recurring: "Regular", both: "One-off or regular" };

export function ServiceImage({ src, className, priority }: { src: string | null; className?: string; priority?: boolean }) {
  return (
    <div className={`relative aspect-[4/3] overflow-hidden bg-mist ${className ?? ""}`}>
      {/* Illustrations are SVG files, or an https image an admin has set, so they are served as they are. */}
      <Image src={src || "/services/house.svg"} alt="" fill unoptimized priority={priority} sizes="(min-width: 1024px) 280px, 50vw" className="object-cover" />
    </div>
  );
}

/** `availability` undefined: no postcode yet, so nothing is claimed. null: checked, and nobody covers it. */
export function ServiceCard({ s, postcode, availability }: { s: CatalogueService; postcode?: string; availability?: Availability | null }) {
  const href = `/services/${s.slug}${postcode ? `?postcode=${encodeURIComponent(postcode)}` : ""}`;
  return (
    <Link href={href} prefetch={false} className="group flex h-full flex-col overflow-hidden rounded-[20px] border border-line bg-white transition-colors hover:border-racing">
      <ServiceImage src={s.image_url} className={availability === null ? "opacity-60 grayscale" : undefined} />
      <div className="flex flex-1 flex-col p-4 md:p-5">
        <h3 className="text-lg font-bold leading-tight text-racing group-hover:underline md:text-xl">{s.name}</h3>
        {s.short_description ? <p className="mt-1 text-[15px] leading-snug text-ink/80">{s.short_description}</p> : null}
        <p className="mt-auto pt-3 text-[15px]">
          {availability ? <><b className="text-racing">From {formatPence(availability.fromPence, { compact: true })}</b> <span className="text-muted">{pricePer(s, availability.period)}</span></>
            : availability === null ? <span className="font-semibold text-moss underline">Tell me when it arrives</span>
            : <span className="text-muted">{HOW[s.booking_type]}</span>}
        </p>
      </div>
    </Link>
  );
}
