import { zipitFetch } from "../../services/zipit_api";

export interface ZipitProfile {
  verified_trades: number;
  reversed_trades: number;
  joined_at?: string;
  flagged?: boolean;
  profile_url?: string;
}

// Zipit reputation of a Steam user. Backend: GET /extension/profiles/{steamid64} (see BACKEND_API.md 5.10).
export async function fetchProfile(steamID: string): Promise<{ ok: boolean; profile?: ZipitProfile; error?: string }> {
  try {
    if (!/^\d{17}$/.test(steamID)) throw new Error("Invalid steam id");
    return { ok: true, profile: await zipitFetch<ZipitProfile>(`/extension/profiles/${steamID}`) };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message || e) };
  }
}
