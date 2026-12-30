import { describe, expect, it } from "vitest";
import type { Listing, SelectedItem } from "../types/listing";
import { auctionEnd, buttonState, earnings, formatEur, isValidPrice, parsePrice, percentOf, priceAt, priceLabel } from "./listing_price";

describe("listing price", () => {
  it("reads prices as whole cents", () => {
    const cases: [string, number | null][] = [
      ["12.5", 1250], ["12,50", 1250], ["0.03", 3], [".5", 50], ["7", 700], ["1.15", 115], ["", null], [".", null], ["1.234", null], ["-1", null], ["1e3", null], ["abc", null],
    ];
    cases.forEach(([text, cents]) => expect(parsePrice(text), text).toBe(cents));
  });

  it("accepts €0.01 up to €1,000,000", () => {
    expect([null, 0, 1, 100_000_000, 100_000_001].map(isValidPrice)).toEqual([false, false, true, true, false]);
  });

  it("splits the price into fee and earnings without losing a cent", () => {
    expect(earnings(1250, 2)).toEqual({ fee: 25, total: 1225 });
    expect(earnings(3, 2)).toEqual({ fee: 0, total: 3 });
    [1, 99, 12345].forEach((c) => expect(earnings(c, 2.5).fee + earnings(c, 2.5).total).toBe(c));
    expect(formatEur(1225)).toBe("€12.25");
  });

  it("converts between price and percent, never below one cent", () => {
    expect(percentOf(150, 100)).toBe(150);
    expect(priceAt(50, 1234)).toBe(617);
    expect(priceAt(1, 3)).toBe(1);
    expect([80, 100, 130].map((p) => priceLabel(p).good)).toEqual([false, true, false]);
  });
});

it("shows when an auction ends, also across midnight and new year", () => {
  expect(auctionEnd("regular", 1, new Date(2026, 11, 30, 12, 0))).toBe("Thursday, 31 Dec");
  expect(auctionEnd("regular", 8, new Date(2026, 11, 30, 12, 0))).toBe("Thursday, 7 Jan");
  expect(auctionEnd("lighting", 8, new Date(2026, 11, 31, 23, 5))).toBe("Friday, 1 Jan, 00:05");
});

describe("buttonState", () => {
  const item: SelectedItem = { assetId: "1", name: "AK", isOwner: true, tradable: true, panelId: "iteminfo0" };
  const listing: Listing = { listing_id: "u", asset_id: "1", price_cents: 3, type: "buy_now", private: false };

  it("shows the list button only for the user's own tradable item", () => {
    expect(buttonState(item, [])).toBe("list");
    expect(buttonState({ ...item, tradable: false }, [])).toBe("hidden");
    expect(buttonState({ ...item, isOwner: false }, [listing])).toBe("hidden");
    expect(buttonState(null, [])).toBe("hidden");
  });

  it("shows the listing of that item only", () => {
    expect(buttonState(item, [listing])).toBe(listing);
    expect(buttonState({ ...item, assetId: "2" }, [listing])).toBe("list");
  });
});
