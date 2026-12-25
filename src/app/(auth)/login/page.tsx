import Link from "next/link";
import { redirect } from "next/navigation";
import { Logo } from "@/components/shared/brand";
import { Notice } from "@/components/ui/card";
import { getSessionUser } from "@/lib/auth/session";
import { homeFor, safeNext } from "@/lib/auth/redirects";
import { LoginForm } from "./login-form";

export const metadata = { title: "Log in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string; email?: string }> }) {
  const sp = await searchParams;
  const user = await getSessionUser();
  if (user && sp.error !== "forbidden") redirect(safeNext(sp.next) ?? homeFor(user.roles));
  return (
    <main id="main" className="mx-auto flex min-h-dvh max-w-[480px] flex-col gap-8 px-5 py-10">
      <Logo />
      <div>
        <h1 className="text-[40px] font-extrabold leading-none text-racing">Log in</h1>
        <p className="mt-2 text-[17px]">Manage your cleans, payments and services.</p>
      </div>
      {sp.error === "forbidden" ? <Notice tone="warning">You&apos;re signed in, but that page isn&apos;t available to your account.</Notice> : null}
      {sp.error === "link" ? <Notice tone="error">That sign-in link has expired or was already used. Request a new one below.</Notice> : null}
      <LoginForm next={safeNext(sp.next) ?? undefined} email={sp.email} />
      <p className="text-[15px] text-muted">New to Rota? <Link href="/book" className="font-semibold text-racing underline">Check availability</Link></p>
    </main>
  );
}
