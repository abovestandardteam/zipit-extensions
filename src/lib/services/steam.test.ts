import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchAllSteamInventory, getSteamAuth } from "./steam";

const EXP = Date.UTC(2026, 10, 27) / 1000;
const STEAM_ID = "76561198000000001";

function makeToken(claims: object) {
  const payload = btoa(JSON.stringify({ sub: STEAM_ID, exp: EXP, ...claims })).replace(/=+$/, "");
  return `eyJhbGciOiJFZERTQSJ9.${payload}.c2ln`;
}
const cookie = (t: string) => `${STEAM_ID}%7C%7C${t}`;

const getCookie = vi.fn();
beforeEach(() => {
  vi.stubGlobal("chrome", { cookies: { get: getCookie } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  getCookie.mockReset();
});

function stubCookies(secure?: string) {
  getCookie.mockImplementation(async ({ name }: { name: string }) =>
    name === "steamLoginSecure" ? (secure === undefined ? null : { value: secure }) : { value: "sess" }
  );
}

/** First fetch = steamcommunity.com refresh, the rest are Steam API pages */
function stubFetch(
  pages: any[],
  steamDate = new Date((EXP - 3600) * 1000),
  protectedPage: any = { assets: [], total_inventory_count: 0 }
) {
  const urls: string[] = [];
  let i = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      urls.push(url);
      if (url === "https://steamcommunity.com") return { ok: true, headers: new Headers({ date: steamDate.toUTCString() }) };
      if (url.includes("contextid=16")) {
        return { ok: true, status: 200, json: async () => ({ response: protectedPage }) };
      }
      const body = pages[Math.min(i++, pages.length - 1)];
      return { ok: true, status: 200, json: async () => ({ response: body }) };
    })
  );
  return urls;
}

const asset = (id: string) => ({ assetid: id, classid: "c" + id, instanceid: "0" });
const desc = (id: string) => ({ classid: "c" + id, instanceid: "0", market_hash_name: "item " + id });

describe("getSteamAuth", () => {
  it("refreshes steamcommunity.com before reading the cookie", async () => {
    const urls = stubFetch([]);
    stubCookies(cookie(makeToken({})));
    const auth = await getSteamAuth();
    expect(auth.steamID).toBe(STEAM_ID);
    expect(urls[0]).toBe("https://steamcommunity.com");
  });

  it("fails without cookies", async () => {
    stubFetch([]);
    stubCookies(undefined);
    await expect(getSteamAuth()).rejects.toThrow("cookies not found");
  });

  it("rejects an expired token by Steam's clock, even if the local clock says valid", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime((EXP - 10) * 1000);
    stubFetch([], new Date((EXP + 1) * 1000));
    stubCookies(cookie(makeToken({})));
    await expect(getSteamAuth()).rejects.toThrow("expired");
  });

  it("accepts a token when only the local clock is ahead", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime((EXP + 86400) * 1000);
    stubFetch([]);
    stubCookies(cookie(makeToken({})));
    await expect(getSteamAuth()).resolves.toMatchObject({ steamID: STEAM_ID });
  });

  it("rejects tokens without exp", async () => {
    stubFetch([]);
    stubCookies(cookie(makeToken({ exp: undefined })));
    await expect(getSteamAuth()).rejects.toThrow("expired");
  });

  it("rejects when cookie steamID and token sub differ", async () => {
    stubFetch([]);
    stubCookies(cookie(makeToken({ sub: "76561198000000002" })));
    await expect(getSteamAuth()).rejects.toThrow("does not match");
  });
});

describe("fetchAllSteamInventory", () => {
  beforeEach(() => stubCookies(cookie(makeToken({}))));

  it("follows last_assetid across pages and reports complete", async () => {
    const urls = stubFetch([
      { assets: [asset("1"), asset("2")], descriptions: [desc("1"), desc("2")], last_assetid: "2", more_items: true, total_inventory_count: 3 },
      { assets: [asset("3")], descriptions: [desc("3")], total_inventory_count: 3 },
    ]);
    const r = await fetchAllSteamInventory();
    expect(r).toMatchObject({ complete: true, fetched_count: 3, missing_count: 0, pages: 3 });
    expect(r.descriptions).toHaveLength(3);
    expect(urls).toHaveLength(4);
    expect(urls[1]).not.toContain("start_assetid");
    expect(urls[2]).toContain("start_assetid=2");
    expect(urls[3]).toContain("contextid=16");
  });

  it("dedupes repeated assets and stops on a repeated page", async () => {
    stubFetch([{ assets: [asset("1")], descriptions: [desc("1")], last_assetid: "1", more_items: true, total_inventory_count: 1 }]);
    const r = await fetchAllSteamInventory();
    expect(r.fetched_count).toBe(1);
    expect(r.complete).toBe(true);
  });

  it("flags missing items when Steam's total is larger than what came back", async () => {
    stubFetch([{ assets: [asset("1")], descriptions: [desc("1")], total_inventory_count: 5 }]);
    const r = await fetchAllSteamInventory();
    expect(r).toMatchObject({ complete: false, missing_count: 4 });
  });

  it("includes trade-protected items from context 16 and flags them", async () => {
    stubFetch(
      [{ assets: [asset("1")], descriptions: [desc("1")], total_inventory_count: 1 }],
      undefined,
      { assets: [asset("9")], descriptions: [desc("9")], total_inventory_count: 1 }
    );
    const r = await fetchAllSteamInventory();
    expect(r).toMatchObject({ complete: true, total_inventory_count: 2, fetched_count: 2 });
    expect(r.assets.map((a) => [a.assetid, a.contextid, a.trade_protected])).toEqual([
      ["1", "2", false],
      ["9", "16", true],
    ]);
  });

  it("reports incomplete if the protected context fails instead of skipping it silently", async () => {
    stubFetch([{ assets: [asset("1")], descriptions: [desc("1")], total_inventory_count: 1 }]);
    const base = globalThis.fetch as any;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: any) =>
      url.includes("contextid=16") ? { ok: false, status: 400 } : base(url, init)));
    const r = await fetchAllSteamInventory();
    expect(r.complete).toBe(false);
    expect(r.contexts.find((c) => c.contextid === "16")?.error).toContain("HTTP 400");
  });

  it("refuses a different Steam account", async () => {
    stubFetch([{ assets: [], total_inventory_count: 0 }]);
    await expect(fetchAllSteamInventory("76561198000000009")).rejects.toThrow("expected Steam account");
  });
});
