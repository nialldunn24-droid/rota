import { Logo } from "@/components/shared/brand";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return <main id="main" className="mx-auto flex min-h-dvh max-w-[480px] flex-col gap-8 px-5 py-10"><Logo />{children}</main>;
}
