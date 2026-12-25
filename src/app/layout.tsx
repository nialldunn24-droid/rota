import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"),
  title: { default: "Rota · Wheelie bin cleaning, every 4 weeks", template: "%s · Rota" },
  description: "Keep your bins fresh and clean with reliable, scheduled cleaning right outside your home. From £12 a month, cancel anytime.",
  icons: { icon: "/icons/icon.svg" },
};

export const viewport: Viewport = { themeColor: "#0E3B2E", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-GB">
      <body>
        <a href="#main" className="sr-only z-50 rounded-full bg-zest px-4 py-3 font-semibold text-racing focus:not-sr-only focus:fixed focus:left-4 focus:top-4">Skip to content</a>
        {children}
      </body>
    </html>
  );
}
