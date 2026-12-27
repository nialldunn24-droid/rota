import { Star } from "lucide-react";
import { formatShortDate } from "@/lib/domain/dates";
import type { PublicReview } from "@/lib/services/catalogue";

export function Stars({ rating, className = "size-4" }: { rating: number; className?: string }) {
  return <span className="inline-flex gap-0.5" role="img" aria-label={`${rating} out of 5`}>{[1, 2, 3, 4, 5].map((n) => <Star key={n} aria-hidden className={`${className} ${n <= Math.round(rating) ? "fill-racing text-racing" : "text-line-strong"}`} />)}</span>;
}

export function Reviews({ reviews, className }: { reviews: PublicReview[]; className?: string }) {
  return (
    <section className={className} aria-labelledby="reviews">
      <h2 id="reviews" className="text-[30px] font-extrabold text-racing md:text-[40px]">From completed bookings</h2>
      <p className="mt-1 text-muted">Only customers whose booking was completed can leave a review.</p>
      <ul className="mt-6 grid gap-4 md:grid-cols-3">
        {reviews.map((r, i) => (
          <li key={i} className="flex flex-col rounded-[20px] border border-line bg-white p-6">
            <Stars rating={r.rating} />
            <blockquote className="mt-3 flex-1 text-[17px] leading-snug">{r.comment}</blockquote>
            <p className="mt-4 text-sm text-muted">{r.first_name} · {r.service} by {r.partner} · {formatShortDate(r.created_at.slice(0, 10))}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
