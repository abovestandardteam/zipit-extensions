import { beforeEach, expect, it, vi } from "vitest";

const state = { enabled: true, permitted: true, steamID: "S1" as string | null, token: true };
vi.mock("../../services/steam", () => ({ readSteamIDFromCookie: async () => state.steamID }));
vi.mock("../../services/steam_permission", () => ({ hasSteamPermission: async () => state.permitted }));
vi.mock("../../services/tracking", () => ({ isTrackingEnabled: async () => state.enabled }));

vi.mock("../../services/zipit_api", () => ({ hasZipitToken: async () => state.token }));
vi.mock("../../../environment", () => ({ getActiveEnv: async () => "live" }));

import { getStatus } from "./get_status";

beforeEach(() => void Object.assign(state, { enabled: true, permitted: true, steamID: "S1", token: true }));

it("compares the browser's Steam account with the Zipit user", async () => {
  expect(await getStatus("S1")).toEqual({ success: true, connected: true, trackingEnabled: true, steam: "OK" });
  expect((await getStatus("S2")).steam).toBe("ACCOUNT_MISMATCH");
  expect((await getStatus()).steam).toBe("OK");
  state.steamID = null;
  expect((await getStatus("S1")).steam).toBe("NOT_LOGGED_IN");
});

it("counts tracking as on only with both the opt-in and the browser permission", async () => {
  state.permitted = false;
  expect((await getStatus("S1")).trackingEnabled).toBe(false);
  Object.assign(state, { permitted: true, enabled: false });
  expect((await getStatus("S1")).trackingEnabled).toBe(false);
});

it("asks for a token after a logout, or when the token is from the other site", async () => {
  expect((await getStatus("S1", "live")).connected).toBe(true);
  expect((await getStatus("S1", "staging")).connected).toBe(false);
  state.token = false;
  expect((await getStatus("S1", "live")).connected).toBe(false);
});
