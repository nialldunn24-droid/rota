import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth/session";
import { PasswordForm } from "../auth-forms";

export const metadata = { title: "Choose a password" };

export default async function ResetPasswordPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login?error=link");
  return (
    <>
      <div>
        <h1 className="text-[40px] font-extrabold leading-none text-racing">Choose a password</h1>
        <p className="mt-2 text-[17px]">{user.email}</p>
      </div>
      <PasswordForm />
    </>
  );
}
