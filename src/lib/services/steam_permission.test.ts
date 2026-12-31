import { afterEach, beforeEach, expect, it, vi } from "vitest";

const enabled = vi.fn();
const push = vi.fn();
let zipitToken: string | undefined;
vi.mock("./steam", () => ({ checkSteamSession: async () => ({ ok: true, steamID: "S1" }) }));
vi.mock("../alarms/steam_token", () => ({ fetchSteamToken: async () => ({ ok: true }) }));
vi.mock("../alarms/trade_ping", () => ({ registerTradeAlarmIfEnabled: async () => {}, TRADE_PING_ALARM: "a" }));
vi.mock("./inventory_push", () => ({ pushInventory: () => push() }));

import { hasSteamPermission } from "./steam_permission";
import { enableTrackingFromClick } from "./tracking";

const request = vi.fn();
const stub = (manifest: object) =>
  vi.stubGlobal("chrome", {
    runtime: { getManifest: () => manifest },
    permissions: { request, contains: async () => false },
    storage: { local: { set: enabled, get: async () => ({ zipitAuthToken: zipitToken }) } },
  });
const CHROME = { optional_host_permissions: ["*://*.steampowered.com/*"] };

beforeEach(() => {
  zipitToken = "t";
  push.mockResolvedValue({ ok: true });
});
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

it("is connected without waiting for the inventory", async () => {
  stub(CHROME);
  request.mockResolvedValue(true);
  push.mockReturnValue(new Promise(() => {})); // never finishes
  expect(await enableTrackingFromClick()).toMatchObject({ ok: true });
});

it("does not claim to be connected without a Zipit login", async () => {
  stub(CHROME);
  request.mockResolvedValue(true);
  zipitToken = undefined;
  expect(await enableTrackingFromClick()).toMatchObject({ ok: false, code: "NOT_CONNECTED" });
  expect(enabled).not.toHaveBeenCalled();
});
