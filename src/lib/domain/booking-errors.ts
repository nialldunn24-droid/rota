/** Turns booking rule violations raised by the database into plain English. */
export function bookingError(message: string): string {
  const m = message.replace(/^ERROR:\s*/, "");
  const table: [RegExp, string][] = [
    [/^price_changed/, "The price has just changed. Check the new price before you book."],
    [/^not_available/, "That partner has just become unavailable. Choose another date or partner."],
    [/^date_unavailable/, "That date is no longer free. Choose another one."],
    [/^already_subscribed/, "This home already has a plan for this service. You can change it in your account."],
    [/^property_in_use/, "This home has live bookings. Add the new address as another home instead."],
    [/^answer_(required|invalid)/, "One of the answers needs another look."],
    [/^offer_closed/, "This request is no longer open. Another partner may have taken it."],
    [/^not_eligible/, "You can't take this on right now. Check your coverage, capacity and documents."],
    [/^reschedule_cutoff_passed|^skip_cutoff_passed|^cancel_cutoff_passed|cutoff/i, "It's too close to the visit to change this online. Report a problem and we'll help."],
    [/^skip_limit_reached/, "You've used all your skips for the last 12 months."],
    [/^pause_range/, "Choose a date in the next six months."],
    [/too many open requests/, "You have a lot of requests waiting already. Give partners a chance to answer them first."],
    [/too many (reports|properties|messages)/, "You've reached the limit for now. Please contact us."],
    [/explicit approval/, "Please confirm you approve the price."],
    [/sign in required/, "Please log in again."],
    [/invalid postcode/, "Enter a full UK postcode."],
    [/already reviewed/, "You've already reviewed this visit."],
    [/not found/, "We couldn't find that. Refresh the page and try again."],
    [/required checks|documents|checks_incomplete/, "Your documents for this service need attention first."],
  ];
  const hit = table.find(([re]) => re.test(m));
  if (hit) return hit[1];
  const coded = /^[a-z]+_[a-z_]+:\s*(.+)$/.exec(m.split("\n")[0]!);
  if (coded) return coded[1]!.replace(/^./, (c) => c.toUpperCase()) + (/[.!?]$/.test(coded[1]!) ? "" : ".");
  console.error("unexpected booking error:", m);
  return "Something went wrong. Please try again.";
}
