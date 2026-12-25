import { notFound } from "next/navigation";
import { Notice } from "@/components/ui/card";
import { LEGAL_SLUGS, readLegal, type LegalSlug } from "@/lib/content/legal";

export function generateStaticParams() { return LEGAL_SLUGS.map((slug) => ({ slug })); }

function Inline({ text }: { text: string }) {
  return <>{text.split(/(\*\*[^*]+\*\*)/).map((part, i) => part.startsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> : part)}</>;
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!LEGAL_SLUGS.includes(slug as LegalSlug)) return {};
  return { title: (await readLegal(slug as LegalSlug)).title };
}

export default async function LegalPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!LEGAL_SLUGS.includes(slug as LegalSlug)) notFound();
  const doc = await readLegal(slug as LegalSlug);
  return (
    <article className="wrap max-w-3xl pb-20 pt-8 md:pt-14">
      <h1 className="text-[40px] font-extrabold leading-none text-racing md:text-[56px]">{doc.title}</h1>
      {!doc.reviewed ? <Notice tone="warning" className="mt-6" title="Draft pending legal review">This document describes how the service works but has not yet been approved by a solicitor.</Notice> : null}
      <div className="mt-8 space-y-4 text-[17px] leading-relaxed">
        {doc.blocks.map((b, i) => b.type === "h2" ? <h2 key={i} className="pt-4 text-2xl font-bold text-racing">{b.text}</h2>
          : b.type === "ul" ? <ul key={i} className="list-disc space-y-2 pl-6">{b.items.map((it) => <li key={it}><Inline text={it} /></li>)}</ul>
          : <p key={i}><Inline text={b.text} /></p>)}
      </div>
    </article>
  );
}
