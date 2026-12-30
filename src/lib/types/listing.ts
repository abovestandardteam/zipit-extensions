// Shapes of /extension/listings (BACKEND_API.md 5.9). All prices are EUR cents.
export type ListingType = "buy_now" | "auction";
/** "lighting" is how the backend and database spell a lightning (60 minutes) auction. */
export type AuctionType = "regular" | "lighting";

export interface Listing {
  listing_id: string;
  asset_id: string;
  price_cents: number;
  type: ListingType;
  private: boolean;
}

export interface ListItemRequest {
  asset_id: string;
  type: ListingType;
  price_cents: number;
  private: boolean;
  /** Auctions only. */
  auction_type?: AuctionType;
  /** Regular auctions only. */
  duration_days?: number;
}

export interface Quote {
  fee_percent: number;
  recommended_price_cents: number | null;
  listing: Listing | null;
}

export interface MyListings {
  listings: Listing[];
  shop_id: string | null;
}

/** The item selected on the Steam inventory page, as reported by inventory_page.ts. */
export interface SelectedItem {
  assetId: string;
  name: string;
  isOwner: boolean;
  tradable: boolean;
  /** id of the panel that shows it: Steam alternates between iteminfo0 and iteminfo1. */
  panelId: string;
}

/** `code` comes from the backend, or NOT_CONNECTED when the user must open Zipit first. */
export type Result<T> = ({ ok: true; siteUrl: string } & T) | { ok: false; siteUrl: string; error: string; code?: string };
