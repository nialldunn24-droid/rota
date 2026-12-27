import { redirect } from "next/navigation";
import { Notice } from "@/components/ui/card";
import { getSessionUser } from "@/lib/auth/session";
import { homeFor, safeNext } from "@/lib/auth/redirects";
import { LoginForm } from "../auth-forms";

export const metadata = { title: "Log in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string; email?: string }> }) {
  const sp = await searchParams;
  const user = await getSessionUser();
  if (user && sp.error !== "forbidden") redirect(safeNext(sp.next) ?? homeFor(user.roles));
  return (
    <>
      <div>
        <h1 className="text-[40px] font-extrabold leading-none text-racing">Log in</h1>
        <p className="mt-2 text-[17px]">Manage your services, bookings and payments.</p>
      </div>
      {sp.error === "forbidden" ? <Notice tone="warning">You&apos;re signed in, but that page isn&apos;t available to your account.</Notice> : null}
      {sp.error === "link" ? <Notice tone="error">That link has expired or was already used. Log in, or request a new one below.</Notice> : null}
      <LoginForm next={safeNext(sp.next) ?? undefined} email={sp.email} />
    </>
  );
}
