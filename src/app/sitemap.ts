import type { MetadataRoute } from "next";
import { env } from "@/lib/env";
import { getCatalogue } from "@/lib/services/catalogue";

export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = env().NEXT_PUBLIC_APP_URL;
  const services = (await getCatalogue()).flatMap((c) => c.services.map((s) => `/services/${s.slug}`));
  return ["/", "/services", "/how-it-works", "/areas", "/faq", "/partners", "/pricing", "/contact", ...services].map((p) => ({ url: `${base}${p}` }));
}
