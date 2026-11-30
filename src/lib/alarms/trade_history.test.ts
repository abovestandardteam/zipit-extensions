import { beforeEach, describe, expect, it, vi } from "vitest";
import { pingTradeHistory } from "./trade_history";
import { pingOfferStates } from "./offer_state";

const post = vi.fn();
vi.mock("../services/zipit_api", () => ({ zipitPost: (...a: any[]) => post(...a) }));

const pending: any[] = [{ trade_id: "t1", asset_id: "100", steam_offer_id: "9", state: "pending", role: "seller", seller_steam_id: "s", buyer_steam_id: "b", created_at: "" }];
const trade = (id: string, assetId: string, newId?: string): any => ({
  steam_trade_id: id, steamid_other: "x", time_init: 1, status: 3,
  received_assets: [{ asset_id: assetId, new_asset_id: newId, class_id: "1" }], given_assets: [],
});

describe("trade tracking filters", () => {
  beforeEach(() => post.mockReset());

  it("sends only history that matches a pending asset (by asset_id or new_asset_id)", async () => {
    const n = await pingTradeHistory([trade("a", "100"), trade("b", "5", "100"), trade("c", "999")], pending, "me");
    expect(n).toBe(2);
    expect(post.mock.calls[0][1].history.map((h: any) => h.steam_trade_id)).toEqual(["a", "b"]);
  });

  it("sends nothing when no trade matches", async () => {
    expect(await pingTradeHistory([trade("c", "999")], pending, "me")).toBe(0);
    expect(post).not.toHaveBeenCalled();
  });

  it("reports offers matched by offer id or asset", async () => {
    const o = (id: string, give: string[]): any => ({ offer_id: id, state: 3, time_updated: 1, escrow_end_date: 0, items_to_give: give, items_to_receive: [] });
    const n = await pingOfferStates([o("9", []), o("8", ["100"]), o("7", ["1"])], pending, "me");
    expect(n).toBe(2);
  });
});
