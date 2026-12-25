import { cn } from "@/lib/utils";

/** Works without JavaScript: a plain GET to /book, which checks on the server. */
export function PostcodeForm({ className, id = "hero-postcode", defaultValue }: { className?: string; id?: string; defaultValue?: string }) {
  return (
    <form action="/book" method="get" className={cn("flex max-w-[520px] gap-2 rounded-full border-2 border-racing bg-white p-2", className)}>
      <label htmlFor={id} className="sr-only">Your postcode</label>
      <input id={id} name="postcode" required autoComplete="postal-code" placeholder="Enter your postcode" defaultValue={defaultValue}
        className="min-w-0 flex-1 rounded-full bg-transparent px-4 text-lg font-medium text-ink outline-none placeholder:text-muted focus-visible:shadow-none focus-visible:outline-none" />
      <button type="submit" className="inline-flex min-h-14 shrink-0 items-center rounded-full bg-zest px-5 font-semibold text-racing hover:bg-zest-dark md:px-6">
        Check<span className="hidden sm:inline">&nbsp;availability</span>
      </button>
    </form>
  );
}
