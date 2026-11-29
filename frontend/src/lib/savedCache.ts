/** What the wishlist and cart will look like once the server agrees (pure; used for optimistic updates). */
import type { CartLine, Listing } from './api';

export function withWish(list: Listing[], listing: Listing, saved: boolean): Listing[] {
  const rest = list.filter((x) => x.id !== listing.id);
  return saved ? [listing, ...rest] : rest;
}

/** quantity 0 removes the line; a new line goes first (the server lists newest first). */
export function withLine(lines: CartLine[], listing: Listing, quantity: number): CartLine[] {
  if (quantity <= 0) return lines.filter((x) => x.listing.id !== listing.id);
  if (lines.some((x) => x.listing.id === listing.id)) return lines.map((x) => (x.listing.id === listing.id ? { ...x, quantity } : x));
  return [{ listing, quantity }, ...lines];
}

/** One order goes to one seller, so the cart checks out in groups. Order of first appearance is kept. */
export function bySeller(lines: CartLine[]): CartLine[][] {
  const groups = new Map<string, CartLine[]>();
  for (const line of lines) groups.set(line.listing.seller_id, [...(groups.get(line.listing.seller_id) ?? []), line]);
  return [...groups.values()];
}

/** For display only; the server computes what is actually charged. Summed in paisa to avoid float drift. */
export const lineTotal = (lines: CartLine[]): number => lines.reduce((sum, x) => sum + Math.round(Number(x.listing.price) * 100) * x.quantity, 0) / 100;
