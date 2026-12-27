import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth/session";
import { homeFor, safeNext } from "@/lib/auth/redirects";
import { RegisterForm } from "../auth-forms";

export const metadata = { title: "Create an account" };

export default async function RegisterPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const next = safeNext((await searchParams).next);
  const user = await getSessionUser();
  if (user) redirect(next ?? homeFor(user.roles));
  return (
    <>
      <div>
        <h1 className="text-[40px] font-extrabold leading-none text-racing">{next?.startsWith("/partners") ? "Start your application" : "Create your account"}</h1>
        <p className="mt-2 text-[17px]">{next?.startsWith("/partners") ? "First, an account to keep your application safe." : "One account for all your home errands."}</p>
      </div>
      <RegisterForm next={next ?? undefined} />
    </>
  );
}
