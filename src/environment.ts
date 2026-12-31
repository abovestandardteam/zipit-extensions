import { StorageKey } from "./lib/storage/keys";
import { ext } from "./lib/ext";

// One build serves both backends. The environment is chosen at runtime:
//  - a request from the staging site (staging.zipit.gg / localhost) -> staging API
//  - a request from the live site (zipit.gg)                        -> live API
// The last site that talked to the extension is remembered so background syncs (alarm, banner)
// keep using the same backend. Default is live.
export type ZipitEnv = "live" | "staging";

// Staging test builds (ZIPIT_ENV=staging) only ever use staging. Set at build time by webpack.
export const isStagingBuild = () => process.env.ZIPIT_ENV === "staging";

const ENVS: Record<ZipitEnv, { api: string; site: string; login: string }> = {
  live: { api: "https://cms.zipit.gg/api", site: "https://zipit.gg", login: "https://cms.zipit.gg/auth" },
  staging: { api: "https://staging.cms.zipit.gg/api", site: "https://staging.zipit.gg", login: "https://staging.cms.zipit.gg/auth" },
};

export const apiUrl = (env: ZipitEnv) => ENVS[env].api;
export const siteUrl = (env: ZipitEnv) => ENVS[env].site;
export const loginUrl = (env: ZipitEnv) => ENVS[env].login;

export function envFromOrigin(origin?: string): ZipitEnv | null {
  if (!origin) return null;
  try {
    const { hostname, protocol } = new URL(origin);
    if (origin === "http://localhost:3000") return "staging";
    if (protocol !== "https:") return null;
    if (hostname === "staging.zipit.gg" || hostname === "staging.cms.zipit.gg") return "staging";
    if (hostname === "zipit.gg" || hostname === "cms.zipit.gg") return "live";
    if (hostname.endsWith(".zipit.gg")) return "staging"; // any other subdomain is treated as non-live
  } catch {}
  return null;
}

export async function getActiveEnv(): Promise<ZipitEnv> {
  if (isStagingBuild()) return "staging";
  const stored = await ext.storage.local.get(StorageKey.ZIPIT_ENV);
  return stored[StorageKey.ZIPIT_ENV] === "staging" ? "staging" : "live";
}

export const setActiveEnv = (env: ZipitEnv) => chrome.storage.local.set({ [StorageKey.ZIPIT_ENV]: env });

// Kept for existing references (popup.tsx, bk.ts).
export const environment = {
  zipit_api_url: ENVS.live.api,
  zipit_login: ENVS.live.login,
  staging_zipit_base_api_url: ENVS.staging.api,
  zipit_base_api_url_live: ENVS.live.api,
};
