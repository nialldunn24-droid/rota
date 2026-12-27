"use client";
import { MailCheck } from "lucide-react";
import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/card";
import { Checkbox, Field, Input } from "@/components/ui/field";
import { register, requestReset, setPassword, signIn, type AuthState } from "./actions";

const withNext = (path: string, next?: string) => (next ? `${path}?next=${encodeURIComponent(next)}` : path);

function Sent({ state }: { state: AuthState }) {
  const text = {
    link: <>If <b>{state.email}</b> has a ROTA account, we&apos;ve sent a sign-in link to it. Open it on this device. It expires in an hour.</>,
    confirm: <>We&apos;ve sent a link to <b>{state.email}</b>. Open it on this device to confirm your email and carry on where you left off. Already have an account? <Link className="font-semibold underline" href="/login">Log in</Link> instead.</>,
    reset: <>If <b>{state.email}</b> has a ROTA account, we&apos;ve sent a link to choose a new password.</>,
  }[state.sent!];
  return (
    <div className="flex flex-col gap-4" role="status">
      <MailCheck className="size-12 text-moss" aria-hidden />
      <h2 className="text-2xl font-extrabold text-racing">Check your email</h2>
      <p className="text-[17px]">{text}</p>
      <p className="text-[15px] text-muted">Nothing arrived? Check your spam folder.</p>
    </div>
  );
}

export function LoginForm({ next, email }: { next?: string; email?: string }) {
  const [state, action, pending] = useActionState<AuthState, FormData>(signIn, {});
  if (state.sent) return <Sent state={state} />;
  return (
    <form action={action} className="flex flex-col gap-5">
      {state.error ? <Notice tone="error">{state.error}</Notice> : null}
      <input type="hidden" name="next" value={next ?? ""} />
      <Field id="email" label="Email"><Input name="email" type="email" autoComplete="email" required defaultValue={state.email ?? email} /></Field>
      <Field id="password" label="Password"><Input name="password" type="password" autoComplete="current-password" /></Field>
      <Link href="/forgot-password" className="-mt-3 inline-flex min-h-11 items-center self-start font-semibold text-racing underline">Forgotten your password?</Link>
      <Button type="submit" name="intent" value="password" size="lg" disabled={pending}>{pending ? "Working…" : "Log in"}</Button>
      <Button type="submit" name="intent" value="link" size="lg" variant="secondary" disabled={pending}>Email me a sign-in link</Button>
      <p className="text-[15px] text-muted">New to ROTA? <Link href={withNext("/register", next)} className="font-semibold text-racing underline">Create an account</Link></p>
    </form>
  );
}

export function RegisterForm({ next }: { next?: string }) {
  const [state, action, pending] = useActionState<AuthState, FormData>(register, {});
  if (state.sent) return <Sent state={state} />;
  return (
    <form action={action} className="flex flex-col gap-5">
      {state.error ? <Notice tone="error">{state.error}</Notice> : null}
      <input type="hidden" name="next" value={next ?? ""} />
      <Field id="fullName" label="Full name"><Input name="fullName" autoComplete="name" required defaultValue={state.name} /></Field>
      <Field id="email" label="Email"><Input name="email" type="email" autoComplete="email" required defaultValue={state.email} /></Field>
      <Field id="password" label="Password" hint="At least 10 characters."><Input name="password" type="password" autoComplete="new-password" minLength={10} required /></Field>
      <Checkbox id="terms" name="terms" required label={<>I accept the <Link className="font-semibold underline" href="/legal/terms" target="_blank">terms</Link> and have read the <Link className="font-semibold underline" href="/legal/privacy" target="_blank">privacy notice</Link>.</>} />
      <Button type="submit" size="lg" disabled={pending}>{pending ? "Creating…" : "Create account"}</Button>
      <p className="text-[15px] text-muted">Already have an account? <Link href={withNext("/login", next)} className="font-semibold text-racing underline">Log in</Link></p>
    </form>
  );
}

export function ForgotForm() {
  const [state, action, pending] = useActionState<AuthState, FormData>(requestReset, {});
  if (state.sent) return <Sent state={state} />;
  return (
    <form action={action} className="flex flex-col gap-5">
      {state.error ? <Notice tone="error">{state.error}</Notice> : null}
      <Field id="email" label="Email"><Input name="email" type="email" autoComplete="email" required defaultValue={state.email} /></Field>
      <Button type="submit" size="lg" disabled={pending}>{pending ? "Sending…" : "Send a reset link"}</Button>
      <Link href="/login" className="inline-flex min-h-11 items-center font-semibold text-racing underline">Back to log in</Link>
    </form>
  );
}

export function PasswordForm() {
  const [state, action, pending] = useActionState<AuthState, FormData>(setPassword, {});
  return (
    <form action={action} className="flex flex-col gap-5">
      {state.error ? <Notice tone="error">{state.error}</Notice> : null}
      <Field id="password" label="New password" hint="At least 10 characters."><Input name="password" type="password" autoComplete="new-password" minLength={10} required /></Field>
      <Field id="confirm" label="Type it again"><Input name="confirm" type="password" autoComplete="new-password" minLength={10} required /></Field>
      <Button type="submit" size="lg" disabled={pending}>{pending ? "Saving…" : "Save password"}</Button>
    </form>
  );
}
