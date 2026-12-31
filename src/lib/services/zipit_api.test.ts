import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { zipitFetch } from "./zipit_api";

const answer = (status: number, body: unknown) =>
  vi.stubGlobal("fetch", async () => ({ ok: false, status, json: async () => body }));

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("chrome", { storage: { local: { get: async () => ({ zipitAuthToken: "T" }) } } });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const CRASH = { message: "SQLSTATE secret", code: 0 };

it("hides a server crash from users but logs the reason", async () => {
  answer(404, CRASH);
  await expect(zipitFetch("/x")).rejects.toMatchObject({ message: "Something went wrong on Zipit. Please try again.", code: undefined });
  expect(console.error).toHaveBeenCalledWith("Zipit API failed:", "HTTP 404 from https://cms.zipit.gg/api/x: SQLSTATE secret");
});

it("shows the server and the reason in a staging build", async () => {
  vi.stubEnv("ZIPIT_ENV", "staging");
  answer(404, CRASH);
  await expect(zipitFetch("/x")).rejects.toThrow("[HTTP 404 from https://staging.cms.zipit.gg/api/x: SQLSTATE secret]");
});

it("keeps the backend's own errors, and a 401 means not connected", async () => {
  answer(422, { code: "NOT_SELLABLE", error: "No." });
  await expect(zipitFetch("/x")).rejects.toMatchObject({ message: "No.", code: "NOT_SELLABLE" });
  answer(401, null);
  await expect(zipitFetch("/x")).rejects.toMatchObject({ code: "NOT_CONNECTED" });
});
