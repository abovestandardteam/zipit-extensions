// Price maths of the "List on Zipit" popup. Everything is in whole EUR cents.
import type { AuctionType, Listing, SelectedItem } from "../types/listing";

export const MIN_CENTS = 1;
export const MAX_CENTS = 100_000_000; // same limit as the site: 1 million euros
export const AUCTION_DAYS = [1, 2, 3, 4, 5, 6, 7, 8]; // same as the site
const LIGHTNING_MINUTES = 60;
export const MAX_PERCENT = 200; // right end of the slider

/** "12,5" -> 1250. Null when it is not a price. */
export function parsePrice(text: string): number | null {
  const m = text.trim().replace(",", ".").match(/^(\d*)(?:\.(\d{0,2}))?$/);
  if (!m || (!m[1] && !m[2])) return null;
  return Number(m[1] || 0) * 100 + Number(((m[2] ?? "") + "00").slice(0, 2));
}

export const isValidPrice = (cents: number | null): cents is number =>
  cents !== null && cents >= MIN_CENTS && cents <= MAX_CENTS;

export const formatEur = (cents: number) => `€${(cents / 100).toFixed(2)}`;

/** Rounded like the site's sell form, so both show the same earnings. */
export function earnings(cents: number, feePercent: number) {
  const total = Math.round(cents - (cents * feePercent) / 100);
  return { fee: cents - total, total };
}

/** "Thursday, 31 Dec", with the time for a lightning auction. In the user's own time zone. */
export function auctionEnd(type: AuctionType, days: number, now = new Date()): string {
  const end = new Date(now);
  if (type === "lighting") end.setMinutes(end.getMinutes() + LIGHTNING_MINUTES);
  else end.setDate(end.getDate() + days);
  const part = (options: Intl.DateTimeFormatOptions) => end.toLocaleDateString("en-US", options);
  const date = `${part({ weekday: "long" })}, ${end.getDate()} ${part({ month: "short" })}`;
  if (type !== "lighting") return date;
  return `${date}, ${`0${end.getHours()}`.slice(-2)}:${`0${end.getMinutes()}`.slice(-2)}`;
}

export const percentOf = (cents: number, recommended: number) => Math.round((cents / recommended) * 100);
export const priceAt = (percent: number, recommended: number) => Math.max(MIN_CENTS, Math.round((recommended * percent) / 100));

export function priceLabel(percent: number): { text: string; good: boolean } {
  if (percent < 90) return { text: "Below average", good: false };
  if (percent > 110) return { text: "Above average", good: false };
  return { text: "Good price", good: true };
}

/** What to show for the selected item: nothing, the list button, or "Listed for". */
export function buttonState(item: SelectedItem | null, listings: Listing[]): "hidden" | "list" | Listing {
  if (!item || !item.isOwner) return "hidden";
  const listing = listings.filter((l) => l.asset_id === item.assetId)[0];
  if (listing) return listing;
  return item.tradable ? "list" : "hidden";
}
