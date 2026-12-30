import { afterEach, expect, it, vi } from "vitest";

const enabled = vi.fn();
vi.mock("./steam", () => ({ checkSteamSession: async () => ({ ok: true, steamID: "S1" }) }));
vi.mock("../alarms/steam_token", () => ({ fetchSteamToken: async () => ({ ok: true }) }));
vi.mock("../alarms/trade_ping", () => ({ registerTradeAlarmIfEnabled: async () => {}, TRADE_PING_ALARM: "a" }));
vi.mock("./inventory_push", () => ({ pushInventory: async () => ({ ok: true }) }));

import { hasSteamPermission } from "./steam_permission";
import { enableTrackingFromClick } from "./tracking";

const request = vi.fn();
const stub = (manifest: object) =>
  vi.stubGlobal("chrome", {
    runtime: { getManifest: () => manifest },
    permissions: { request, contains: async () => false },
    storage: { local: { set: enabled } },
  });
const CHROME = { optional_host_permissions: ["*://*.steampowered.com/*"] };

afterEach(() => {
  vi.unstubAllGlobals();
  request.mockReset();
  enabled.mockReset();
});

it("asks for the permission within the click itself, then enables", async () => {
  stub(CHROME);
  request.mockResolvedValue(true);
  const result = enableTrackingFromClick();
  expect(request).toHaveBeenCalledWith({ origins: ["*://*.steampowered.com/*"] }); // before any await
  expect(await result).toMatchObject({ ok: true });
  expect(enabled).toHaveBeenCalledWith({ zipitTrackingEnabled: true });
});

it("saves nothing when the user denies", async () => {
  stub(CHROME);
  request.mockResolvedValue(false);
  expect(await enableTrackingFromClick()).toMatchObject({ ok: false, code: "PERMISSION_DENIED" });
  expect(enabled).not.toHaveBeenCalled();
});

it("does not ask in Firefox, where the hosts are granted at install", async () => {
  stub({});
  expect(await hasSteamPermission()).toBe(true);
  expect(await enableTrackingFromClick()).toMatchObject({ ok: true });
  expect(request).not.toHaveBeenCalled();
});
