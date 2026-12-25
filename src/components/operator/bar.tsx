import Link from "next/link";
import { ArrowLeft } from "lucide-react";

export function OpBar({ title, sub, back, right }: { title?: string; sub?: string; back?: { href: string; label: string }; right?: React.ReactNode }) {
  return (
    <header className="flex items-center justify-between gap-3 px-4 pb-2 pt-5">
      <div className="min-w-0">
        {back ? <Link href={back.href} className="-ml-2 inline-flex min-h-14 items-center gap-2 px-2 text-lg font-bold"><ArrowLeft className="size-6" aria-hidden />{back.label}</Link> : null}
        {sub ? <p className="text-[15px] text-[#C9D8CF]">{sub}</p> : null}
        {title ? <h1 className="font-display text-[30px] font-extrabold leading-tight">{title}</h1> : null}
      </div>
      {right}
    </header>
  );
}
