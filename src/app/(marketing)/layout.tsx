import { SiteFooter, SiteHeader } from "@/components/marketing/site-header";
import { getSessionUser } from "@/lib/auth/session";
import { getSupportContact } from "@/lib/services/public-content";

export default async function MarketingLayout({ children }: { children: React.ReactNode }) {
  const [user, contact] = await Promise.all([getSessionUser(), getSupportContact()]);
  return (
    <>
      <SiteHeader signedIn={Boolean(user)} />
      <main id="main">{children}</main>
      <SiteFooter email={contact.email} phone={contact.phone} />
    </>
  );
}
