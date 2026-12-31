import { afterEach, beforeEach, expect, it, vi } from "vitest";

let store: Record<string, unknown>;
const request = vi.fn();
let loginCookie: object | null;

import { isLoggedOut, logout, logoutIfLoginIsGone, onCookieChanged, rememberLoginSite } from "./logout";

beforeEach(() => {
  loginCookie = null;
  store = { zipitEnv: "live", zipitAuthToken: "T", steamToken: { token: "S" }, steamSessionID: "X", steamTokenLastOk: {}, zipitTrackingEnabled: true };
  request.mockReset().mockResolvedValue({ ok: true });
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("chrome", {
    cookies: { get: async () => loginCookie },
    storage: {
      local: {
        get: async (key: string) => ({ [key]: store[key] }),
        set: async (values: object) => void Object.assign(store, values),
        remove: async (keys: string[]) => keys.forEach((k) => delete store[k]),
      },
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

it("removes the tokens here and cancels the Zipit one on the server", async () => {
  await logout("live");
  expect(store).toEqual({ zipitEnv: "live", zipitTrackingEnabled: true, zipitLoggedOut: true });
  expect(request).toHaveBeenCalledWith("https://cms.zipit.gg/api/steam_logout", { headers: { Authorization: "Bearer T" } });
});

it("removes the tokens even when the server cannot be reached", async () => {
  request.mockRejectedValue(new Error("offline"));
  expect(await logout("live")).toEqual({ success: true });
  expect(store.zipitAuthToken).toBeUndefined();
});

it("ignores a logout on the other site", async () => {
  await logout("staging");
  expect(store.zipitAuthToken).toBe("T");
  expect(request).not.toHaveBeenCalled();
});

it("makes no request when there is no token", async () => {
  delete store.zipitAuthToken;
  await logout("live");
  expect(request).not.toHaveBeenCalled();
});

it("does not take a user without a token (update from an old version) for logged out", async () => {
  delete store.zipitAuthToken;
  expect(await isLoggedOut()).toBe(false);
  await logout("live");
  expect(await isLoggedOut()).toBe(true);
});

const change = (over: object = {}, cookie: object = {}) =>
  onCookieChanged({ removed: true, cause: "expired_overwrite", ...over, cookie: { name: "Bearer_Token", domain: "zipit.gg", ...cookie } } as any);

it("logs out when the site's login cookie is removed", async () => {
  await change();
  expect(store.zipitAuthToken).toBeUndefined();
  store.zipitAuthToken = "T2";
  store.zipitEnv = "staging";
  await change({}, { domain: "staging.zipit.gg" });
  expect(store.zipitAuthToken).toBeUndefined();
});

it("stays logged in for any other cookie change", async () => {
  await change({ removed: false });
  await change({ cause: "overwrite" });
  await change({}, { name: "ustid" });
  await change({}, { domain: "steamcommunity.com" });
  await change({}, { domain: "staging.zipit.gg" }); // the token is from the live site
  loginCookie = { value: "new" }; // renewed
  await change();
  expect(store.zipitAuthToken).toBe("T");
});

it("handles the site's message and the cookie as one logout", async () => {
  await Promise.all([logout("live"), change(), logout("live")]);
  expect(request).toHaveBeenCalledTimes(1);
});

it("catches a logout that was missed when it happened", async () => {
  loginCookie = { value: "x" };
  await rememberLoginSite("https://zipit.gg");
  await logoutIfLoginIsGone();
  expect(store.zipitAuthToken).toBe("T"); // still logged in
  loginCookie = null;
  await logoutIfLoginIsGone();
  expect(store.zipitAuthToken).toBeUndefined();
});

it("never guesses when the login cookie could not be read at login", async () => {
  await rememberLoginSite("https://zipit.gg"); // private window or container
  await logoutIfLoginIsGone();
  expect(store.zipitAuthToken).toBe("T");
});
