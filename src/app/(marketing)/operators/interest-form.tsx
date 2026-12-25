"use client";
import { useActionState } from "react";
import { registerOperatorInterest } from "@/app/(consumer)/book/actions";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/field";

export function InterestForm() {
  const [state, action, pending] = useActionState(registerOperatorInterest, { ok: false } as { ok: boolean; error?: string });
  if (state.ok) return <Notice tone="success" title="Thanks, you're registered.">We&apos;ll contact you when we&apos;re recruiting near you.</Notice>;
  return (
    <form action={action} className="flex flex-col gap-4">
      {state.error ? <Notice tone="error">{state.error}</Notice> : null}
      <Field id="op-email" label="Email"><Input name="email" type="email" autoComplete="email" required /></Field>
      <Field id="op-postcode" label="Postcode you'd like to work in"><Input name="postcode" autoComplete="postal-code" required /></Field>
      <Button type="submit" size="lg" disabled={pending}>{pending ? "Sending…" : "Register my interest"}</Button>
    </form>
  );
}
