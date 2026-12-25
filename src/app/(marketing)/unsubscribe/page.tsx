import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/card";
import { confirmUnsubscribe } from "./actions";

export const metadata = { title: "Unsubscribe", robots: { index: false } };

/** Human unsubscribe page. Requires a click (link scanners prefetch GET), then calls unsubscribe_by_token. */
export default async function UnsubscribePage({ searchParams }: { searchParams: Promise<{ token?: string; done?: string; invalid?: string }> }) {
  const sp = await searchParams;
  return (
    <div className="wrap max-w-xl py-20">
      <h1 className="text-[40px] font-extrabold leading-tight text-racing">Unsubscribe from offers</h1>
      {sp.done ? (
        <Notice tone="success" className="mt-6" title="You're unsubscribed.">We won&apos;t send you offers by email or text. You&apos;ll still get messages about cleans you&apos;ve booked.</Notice>
      ) : sp.invalid || !sp.token ? (
        <Notice tone="error" className="mt-6">This link isn&apos;t valid any more. You can turn off offers in your account settings.</Notice>
      ) : (
        <form action={confirmUnsubscribe} className="mt-6 flex flex-col gap-4">
          <p className="text-lg">Stop all offers by email and text? Service messages about your cleans and payments aren&apos;t affected.</p>
          <input type="hidden" name="token" value={sp.token} />
          <Button size="lg" className="self-start">Unsubscribe</Button>
        </form>
      )}
    </div>
  );
}
