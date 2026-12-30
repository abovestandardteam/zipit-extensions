import { beforeEach, expect, it, vi } from "vitest";

const state = { enabled: true, permitted: true, steamID: "S1" as string | null };
vi.mock("../../services/steam", () => ({ readSteamIDFromCookie: async () => state.steamID }));
vi.mock("../../services/steam_permission", () => ({ hasSteamPermission: async () => state.permitted }));
vi.mock("../../services/tracking", () => ({ isTrackingEnabled: async () => state.enabled }));

import { getStatus } from "./get_status";

beforeEach(() => void Object.assign(state, { enabled: true, permitted: true, steamID: "S1" }));

it("compares the browser's Steam account with the Zipit user", async () => {
  expect(await getStatus("S1")).toEqual({ success: true, trackingEnabled: true, steam: "OK" });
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
