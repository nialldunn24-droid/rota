"use client";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { submitContact, type ContactState } from "./actions";

export function ContactForm() {
  const [state, action, pending] = useActionState<ContactState, FormData>(submitContact, { ok: false });
  if (state.ok) return <Notice tone="success" title="Thanks, we've got your message.">We reply within one working day.</Notice>;
  const e = state.errors ?? {};
  return (
    <form action={action} className="flex flex-col gap-5" noValidate>
      {state.message ? <Notice tone="error">{state.message}</Notice> : null}
      <Field id="name" label="Your name" error={e.name}><Input name="name" autoComplete="name" required /></Field>
      <Field id="email" label="Email" error={e.email}><Input name="email" type="email" autoComplete="email" required /></Field>
      <Field id="postcode" label="Postcode (optional)"><Input name="postcode" autoComplete="postal-code" /></Field>
      <Field id="topic" label="What's it about?">
        <Select name="topic" defaultValue="other">
          <option value="booking">Booking</option><option value="my_cleans">My cleans</option><option value="payments">Payments</option>
          <option value="operator">Becoming a partner</option><option value="other">Something else</option>
        </Select>
      </Field>
      <Field id="message" label="Message" error={e.message}><Textarea name="message" required /></Field>
      <div aria-hidden className="hidden"><label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label></div>
      <Button type="submit" size="lg" disabled={pending} className="self-start">{pending ? "Sending…" : "Send message"}</Button>
    </form>
  );
}
