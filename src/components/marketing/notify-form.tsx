"use client";
import { useActionState } from "react";
import { notifyMe, type WaitlistState } from "@/app/(marketing)/services/actions";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/field";

export function NotifyForm({ postcode, service, services }: { postcode: string; service?: { slug: string; name: string }; services?: { slug: string; name: string }[] }) {
  const [state, action, pending] = useActionState<WaitlistState, FormData>(notifyMe, { ok: false });
  if (state.ok) return <Notice tone="success" title="You're on the list.">We&apos;ll email you when {service ? service.name.toLowerCase() : "it"} is available at {postcode}. Interest like yours decides where we recruit partners next.</Notice>;
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="postcode" value={postcode} />
      {service ? <input type="hidden" name="service" value={service.slug} /> : (
        <Field id="nf-service" label="Which service?"><Select name="service" defaultValue=""><option value="">Anything new in my area</option>{services?.map((s) => <option key={s.slug} value={s.slug}>{s.name}</option>)}</Select></Field>
      )}
      <Field id="nf-email" label="Your email" error={state.error}><Input name="email" type="email" autoComplete="email" required defaultValue={state.email} /></Field>
      <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Tell me when it's available"}</Button>
      <p className="text-sm text-muted">Only used for this. Unsubscribe any time.</p>
    </form>
  );
}
