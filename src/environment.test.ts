import { afterEach, describe, expect, it, vi } from "vitest";
import { getActiveEnv } from "./environment";

const stored = (env?: string) =>
  vi.stubGlobal("chrome", { storage: { local: { get: async () => ({ zipitEnv: env }) } } });
vi.mock("./lib/ext", () => ({ ext: { storage: { local: { get: (k: string) => (globalThis as any).chrome.storage.local.get(k) } } } }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("getActiveEnv", () => {
  it("a staging build stays on staging even after the live site was used", async () => {
    vi.stubEnv("ZIPIT_ENV", "staging");
    stored("live");
    expect(await getActiveEnv()).toBe("staging");
  });

  it("a live build defaults to live and follows the last site used", async () => {
    vi.stubEnv("ZIPIT_ENV", "live");
    stored();
    expect(await getActiveEnv()).toBe("live");
    stored("staging");
    expect(await getActiveEnv()).toBe("staging");
  });
});
