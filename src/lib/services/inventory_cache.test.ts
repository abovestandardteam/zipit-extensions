import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ID = "76561198000000001";
const fetchAll = vi.fn();
const readId = vi.fn();
vi.mock("./steam", () => ({ fetchAllSteamInventory: (...a: any[]) => fetchAll(...a), readSteamIDFromCookie: () => readId() }));

import { getInventory } from "./inventory_cache";

let store: Record<string, any>;
const inv = (over: object = {}) => ({ steamid: ID, complete: true, fetched_count: 2, assets: [], ...over });

beforeEach(() => {
  store = {};
  fetchAll.mockReset().mockResolvedValue(inv());
  readId.mockReset().mockResolvedValue(ID);
  vi.stubGlobal("chrome", {
    storage: { local: { get: async (k: string) => ({ [k]: store[k] }), set: async (o: object) => void Object.assign(store, o) } },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("getInventory cache", () => {
  it("calls Steam once, then serves reloads from the cache", async () => {
    const a = await getInventory();
    const b = await getInventory();
    const c = await getInventory();
    expect(fetchAll).toHaveBeenCalledTimes(1);
    expect([a.fromCache, b.fromCache, c.fromCache]).toEqual([false, true, true]);
  });

  it("force refreshes from Steam", async () => {
    await getInventory();
    await getInventory({ force: true });
    expect(fetchAll).toHaveBeenCalledTimes(2);
  });

  it("refetches once the cache is older than the window", async () => {
    vi.useFakeTimers();
    await getInventory();
    vi.setSystemTime(Date.now() + 126 * 60 * 1000);
    await getInventory();
    expect(fetchAll).toHaveBeenCalledTimes(2);
  });

  it("never serves another account's cache", async () => {
    await getInventory();
    readId.mockResolvedValue("76561198000000002");
    fetchAll.mockResolvedValue(inv({ steamid: "76561198000000002" }));
    const r = await getInventory();
    expect(r.fromCache).toBe(false);
    expect(fetchAll).toHaveBeenCalledTimes(2);
  });

  it("rejects a Steam login that is not the expected Zipit account", async () => {
    await expect(getInventory({ expectedSteamID: "76561198999999999" })).rejects.toThrow("expected Steam account");
    expect(fetchAll).not.toHaveBeenCalled();
  });

  it("does not cache an incomplete inventory", async () => {
    fetchAll.mockResolvedValue(inv({ complete: false }));
    await getInventory();
    await getInventory();
    expect(fetchAll).toHaveBeenCalledTimes(2);
  });

  it("shares one Steam load between overlapping callers", async () => {
    await Promise.all([getInventory(), getInventory(), getInventory()]);
    expect(fetchAll).toHaveBeenCalledTimes(1);
  });
});
