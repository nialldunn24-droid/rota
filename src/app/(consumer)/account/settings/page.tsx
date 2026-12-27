import Link from "next/link";
import { Card } from "@/components/ui/card";
import { SectionTitle } from "@/components/portal/bits";
import { PreferencesForm, ProfileForm, type Prefs } from "@/components/portal/controls";
import { PasswordForm } from "@/app/(auth)/auth-forms";
import { requireUser } from "@/lib/auth/session";
import { MARKETING_CONSENT_WORDING } from "@/lib/domain/consent";
import { getCustomerHome } from "@/lib/services/portal";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const user = await requireUser("/account/settings");
  const home = await getCustomerHome(user.id);
  const db = await createClient();
  const { data: prefs } = await db.from("notification_preferences")
    .select("transactional_sms,transactional_email,whatsapp_opt_in,marketing_email,marketing_sms").eq("profile_id", user.id).maybeSingle();
  const p: Prefs = prefs ?? { transactional_sms: true, transactional_email: true, whatsapp_opt_in: false, marketing_email: false, marketing_sms: false };
  return (
    <div className="flex max-w-[760px] flex-col gap-8">
      <h1 className="text-[36px] font-extrabold text-racing">Settings</h1>
      <Card><SectionTitle>Your details</SectionTitle><ProfileForm fullName={home.profile.full_name} phone={home.profile.phone} email={home.profile.email} /></Card>
      <Card><SectionTitle>Password</SectionTitle><p className="mb-4 text-muted">Set or change the password for this account.</p><PasswordForm /></Card>
      <Card><SectionTitle>Messages</SectionTitle><PreferencesForm prefs={p} wording={MARKETING_CONSENT_WORDING} /></Card>
      <Card>
        <SectionTitle>Your data</SectionTitle>
        <p className="text-muted">To get a copy of your data or close your account, email <a className="font-semibold text-racing underline" href={`mailto:${home.settings.support_email}`}>{home.settings.support_email}</a>. See our <Link className="underline" href="/legal/privacy">privacy notice</Link>.</p>
        <form action="/auth/signout" method="post" className="mt-5"><button className="min-h-12 font-semibold text-racing underline-offset-4 hover:underline">Sign out</button></form>
      </Card>
    </div>
  );
}
