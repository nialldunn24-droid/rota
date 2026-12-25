"use client";
import { MailCheck } from "lucide-react";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/field";
import { sendMagicLink, type LoginState } from "./actions";

export function LoginForm({ next, email }: { next?: string; email?: string }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(sendMagicLink, { sent: false });
  if (state.sent) {
    return (
      <div className="flex flex-col gap-4" role="status">
        <MailCheck className="size-12 text-moss" aria-hidden />
        <h2 className="text-2xl font-extrabold text-racing">Check your email</h2>
        <p className="text-[17px]">If <b>{state.email}</b> has a Rota account, we&apos;ve sent a sign-in link to it. Open it on this device. It expires in an hour.</p>
        <p className="text-[15px] text-muted">Nothing arrived? Check your spam folder, or use the email you booked with.</p>
      </div>
    );
  }
  return (
    <form action={action} className="flex flex-col gap-5">
      {state.error ? <Notice tone="error">{state.error}</Notice> : null}
      <input type="hidden" name="next" value={next ?? ""} />
      <Field id="email" label="Email" hint="The email you booked with. We'll send you a sign-in link, no password needed.">
        <Input name="email" type="email" autoComplete="email" required defaultValue={email} />
      </Field>
      <Button type="submit" size="lg" disabled={pending}>{pending ? "Sending…" : "Email me a sign-in link"}</Button>
    </form>
  );
}
