import { ForgotForm } from "../auth-forms";

export const metadata = { title: "Reset your password" };

export default function ForgotPasswordPage() {
  return (
    <>
      <div>
        <h1 className="text-[40px] font-extrabold leading-none text-racing">Reset your password</h1>
        <p className="mt-2 text-[17px]">We&apos;ll email you a link to choose a new one.</p>
      </div>
      <ForgotForm />
    </>
  );
}
