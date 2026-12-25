import type { Metadata, Viewport } from "next";
import { OpRuntime, OpTabs } from "@/components/operator/shell";
import { requireRole } from "@/lib/auth/session";

export const metadata: Metadata = {
  title: { default: "Today", template: "%s · Rota Operator" },
  manifest: "/operator.webmanifest",
  appleWebApp: { capable: true, title: "Rota Ops", statusBarStyle: "black-translucent" },
  icons: { icon: "/icons/icon.svg", apple: "/icons/apple-touch-icon.png" },
  robots: { index: false },
};
export const viewport: Viewport = { themeColor: "#0A2D23", width: "device-width", initialScale: 1, viewportFit: "cover" };

export default async function OperatorLayout({ children }: { children: React.ReactNode }) {
  await requireRole("operator", "/operator");
  return (
    <div className="min-h-dvh bg-op-bg text-chalk">
      <OpRuntime />
      <main id="main" className="mx-auto flex min-h-dvh max-w-xl flex-col pb-[calc(88px+env(safe-area-inset-bottom))] pt-[env(safe-area-inset-top)]">{children}</main>
      <OpTabs />
    </div>
  );
}
