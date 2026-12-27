"use client";
import { X } from "lucide-react";
import { useState } from "react";
import { uploadBookingPhoto } from "@/app/(consumer)/services/[slug]/book/actions";
import { Field, Input, Textarea } from "@/components/ui/field";
import type { AnswerValue, Question } from "@/lib/domain/services";
import { compressPhoto } from "@/lib/operator/capture";
import { cn } from "@/lib/utils";

/** A card-style choice. Also used for frequencies, dates, partners and homes. */
export function Choice({ name, checked, onChange, children, type = "radio", className }: { name: string; checked: boolean; onChange: () => void; children: React.ReactNode; type?: "radio" | "checkbox"; className?: string }) {
  return (
    <label className={cn("flex min-h-14 cursor-pointer items-center gap-3 rounded-[16px] border-2 bg-white px-4 py-3 has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-zest", checked ? "border-racing" : "border-line hover:border-line-strong", className)}>
      <input type={type} name={name} checked={checked} onChange={onChange} className="size-5 shrink-0 accent-racing" />
      <span className="min-w-0 flex-1">{children}</span>
    </label>
  );
}

export function QuestionInput({ q, value, error, onChange }: { q: Question; value: AnswerValue | undefined; error?: string | null; onChange: (v: AnswerValue | undefined) => void }) {
  const id = `q-${q.key}`;
  const label = <>{q.label}{q.required ? null : <span className="font-normal text-muted"> (optional)</span>}</>;
  if (q.kind === "text") return <Field id={id} label={label} hint={q.help} error={error}><Input value={String(value ?? "")} maxLength={300} onChange={(e) => onChange(e.target.value)} /></Field>;
  if (q.kind === "textarea") return <Field id={id} label={label} hint={q.help} error={error}><Textarea value={String(value ?? "")} maxLength={2000} onChange={(e) => onChange(e.target.value)} /></Field>;
  if (q.kind === "number") {
    const n = Number(value ?? q.min_value ?? 1), set = (v: number) => onChange(Math.max(q.min_value ?? 0, Math.min(q.max_value ?? 999, v)));
    return (
      <div role="group" aria-labelledby={`${id}-l`} className="flex items-center justify-between gap-4 rounded-[16px] border-2 border-line bg-white p-4">
        <div><p id={`${id}-l`} className="font-semibold">{label}</p>{q.help ? <p className="text-sm text-muted">{q.help}</p> : null}{error ? <p role="alert" className="text-sm font-semibold text-error">{error}</p> : null}</div>
        <div className="flex items-center gap-2">
          <button type="button" aria-label={`Fewer: ${q.label}`} disabled={n <= (q.min_value ?? 0)} onClick={() => set(n - 1)} className="grid size-12 place-items-center rounded-full border-2 border-racing text-2xl font-semibold text-racing disabled:opacity-35">−</button>
          <output aria-live="polite" className="min-w-9 text-center font-display text-2xl font-extrabold tabular-nums">{n}</output>
          <button type="button" aria-label={`More: ${q.label}`} disabled={q.max_value !== null && n >= q.max_value} onClick={() => set(n + 1)} className="grid size-12 place-items-center rounded-full border-2 border-racing text-2xl font-semibold text-racing disabled:opacity-35">+</button>
        </div>
      </div>
    );
  }
  const options = q.kind === "boolean" ? [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }] : q.options;
  const many = Array.isArray(value) ? value : [];
  return (
    <fieldset aria-describedby={error ? `${id}-e` : undefined}>
      <legend className="font-semibold">{label}</legend>
      {q.help ? <p className="text-sm text-muted">{q.help}</p> : null}
      {error ? <p id={`${id}-e`} role="alert" className="text-sm font-semibold text-error">{error}</p> : null}
      {q.kind === "photo" ? <Photos paths={many} onChange={onChange} /> : (
        <div className={cn("mt-2 grid gap-2", options.length > 3 || q.kind === "boolean" ? "grid-cols-2" : "")}>
          {options.map((o) => q.kind === "multiselect"
            ? <Choice key={o.value} type="checkbox" name={id} checked={many.includes(o.value)} onChange={() => onChange(many.includes(o.value) ? many.filter((x) => x !== o.value) : [...many, o.value])}>{o.label}</Choice>
            : <Choice key={o.value} name={id} checked={q.kind === "boolean" ? value === (o.value === "yes") : value === o.value} onChange={() => onChange(q.kind === "boolean" ? o.value === "yes" : o.value)}>{o.label}</Choice>)}
        </div>
      )}
    </fieldset>
  );
}

function Photos({ paths, onChange }: { paths: string[]; onChange: (v: string[]) => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  async function add(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true); setError(null);
    const next = [...paths];
    for (const f of Array.from(files).slice(0, 5 - paths.length)) {
      try {
        const blob = await compressPhoto(f), form = new FormData();
        form.set("photo", new File([blob], "photo.jpg", { type: blob.type || "image/jpeg" }));
        const r = await uploadBookingPhoto(form);
        if (r.path) { next.push(r.path); setPreviews((p) => ({ ...p, [r.path!]: URL.createObjectURL(blob) })); onChange([...next]); } else setError(r.error ?? null);
      } catch { setError("We couldn't read that photo. Try a different one."); }
    }
    setBusy(false);
  }
  return (
    <div className="mt-2">
      <ul className="flex flex-wrap gap-3">
        {paths.map((p, i) => (
          <li key={p} className="relative size-24 overflow-hidden rounded-[12px] border border-line bg-mist">
            {/* eslint-disable-next-line @next/next/no-img-element -- local object URL */}
            {previews[p] ? <img src={previews[p]} alt={`Photo ${i + 1}`} className="size-full object-cover" /> : <span className="grid size-full place-items-center text-sm font-semibold text-racing">Photo {i + 1}</span>}
            <button type="button" onClick={() => onChange(paths.filter((x) => x !== p))} aria-label={`Remove photo ${i + 1}`} className="absolute right-0 top-0 grid size-10 place-items-center rounded-bl-[12px] bg-white/90"><X className="size-4" /></button>
          </li>
        ))}
        {paths.length < 5 ? (
          <li><label className="grid size-24 cursor-pointer place-items-center rounded-[12px] border-2 border-dashed border-line-strong text-center text-sm font-semibold text-racing has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-zest">
            {busy ? "Adding…" : "Add photo"}<input type="file" accept="image/*" multiple className="sr-only" disabled={busy} onChange={(e) => { void add(e.target.files); e.target.value = ""; }} />
          </label></li>
        ) : null}
      </ul>
      {error ? <p role="alert" className="mt-2 text-sm font-semibold text-error">{error}</p> : null}
    </div>
  );
}
