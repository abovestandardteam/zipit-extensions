import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.fn();
vi.mock("../../services/inventory_push", () => ({ pushInventory: (...a: any[]) => push(...a) }));
vi.mock("../../services/steam", () => ({ getSteamAuth: async () => ({ steamID: "S1" }) }));

import { getListings, getQuote, listItem } from "./list_item";

let store: Record<string, any>;
const fetchMock = vi.fn();
const answer = (status: number, body: object) => ({ ok: status < 300, status, json: async () => body });
const notFound = () => answer(404, { status: "error", code: "ITEM_NOT_FOUND", error: "not yet" });

beforeEach(() => {
  store = { zipitAuthToken: "tok", zipitEnv: "staging" };
  push.mockReset().mockResolvedValue({ ok: true });
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("chrome", { storage: { local: { get: async (k: string) => ({ [k]: store[k] }) } } });
});
afterEach(() => vi.unstubAllGlobals());

describe("list on Zipit", () => {
  it("sends only the known fields, with the Steam account that is logged in", async () => {
    fetchMock.mockResolvedValue(answer(200, { listing: { listing_id: "u" } }));
    const req: any = { asset_id: "1", type: "buy_now", price_cents: 5, private: true, steamid: "evil" };
    expect(await listItem(req)).toEqual({ ok: true, siteUrl: "https://staging.zipit.gg", listing: { listing_id: "u" } });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://staging.cms.zipit.gg/api/extension/listings");
    expect(init.headers.Authorization).toBe("Bearer tok");
    expect(JSON.parse(init.body)).toEqual({ steamid: "S1", asset_id: "1", type: "buy_now", price_cents: 5, private: true });
  });

  it("passes the backend's message and code on", async () => {
    fetchMock.mockResolvedValue(answer(409, { code: "ALREADY_LISTED", error: "Already listed" }));
    expect(await listItem({ asset_id: "1" } as any)).toMatchObject({ ok: false, code: "ALREADY_LISTED", error: "Already listed" });
  });

  it("reports a missing or refused token as not connected", async () => {
    fetchMock.mockResolvedValue(answer(401, { code: "UNAUTHORIZED", error: "x" }));
    expect(await getListings()).toMatchObject({ ok: false, code: "NOT_CONNECTED" });
    delete store.zipitAuthToken;
    expect(await getListings()).toMatchObject({ ok: false, code: "NOT_CONNECTED" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("syncs the inventory once when Zipit does not know the item", async () => {
    fetchMock.mockResolvedValueOnce(notFound()).mockResolvedValueOnce(answer(200, { fee_percent: 2 }));
    expect(await getQuote("1")).toMatchObject({ ok: true, fee_percent: 2 });
    expect(push).toHaveBeenCalledTimes(1);

    fetchMock.mockReset().mockResolvedValue(notFound());
    expect(await getQuote("1")).toMatchObject({ ok: false, code: "ITEM_NOT_FOUND" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
