import { StorageKey } from "../storage/keys";
import { ext } from "../ext";

// Shared "don't hammer Steam" guard. When Steam answers 429/403 every Steam caller (token sync,
// inventory, trade ping) stops until a cooldown passes. Each repeated failure doubles the wait.
const BASE_WAIT_MS = 5 * 60 * 1000;
const MAX_WAIT_MS = 60 * 60 * 1000;
const FORBIDDEN_WAIT_MS = 2 * 60 * 1000; // 403 is usually an expired token, which re-login fixes - never escalate it

type Block = { until: number; strikes: number };

async function readBlock(): Promise<Block | null> {
  try {
    const s = await ext.storage.local.get(StorageKey.STEAM_BLOCKED_UNTIL);
    return (s?.[StorageKey.STEAM_BLOCKED_UNTIL] as Block | undefined) ?? null;
  } catch {
    return null; // storage unavailable (e.g. unit tests): behave as "not blocked"
  }
}

export async function assertSteamNotBlocked(): Promise<void> {
  const b = await readBlock();
  if (b && b.until > Date.now()) {
    throw new Error(`Steam is limiting requests; paused until ${new Date(b.until).toISOString()}`);
  }
}

// Call after every Steam HTTP response. 429 starts (and doubles) the cooldown, 403 a short fixed one, a success clears it.
export async function recordSteamResponse(resp: Response): Promise<void> {
  try {
    if (resp.ok) {
      if (await readBlock()) await ext.storage.local.remove(StorageKey.STEAM_BLOCKED_UNTIL as string);
      return;
    }
    if (resp.status === 403) {
      await ext.storage.local.set({ [StorageKey.STEAM_BLOCKED_UNTIL]: { until: Date.now() + FORBIDDEN_WAIT_MS, strikes: 0 } });
      return;
    }
    if (resp.status !== 429) return;
    const prev = await readBlock();
    const strikes = (prev?.strikes ?? 0) + 1;
    const retryAfter = Number(resp.headers?.get?.("retry-after")) * 1000;
    const wait = Math.min(Math.max(retryAfter || 0, BASE_WAIT_MS * 2 ** (strikes - 1)), MAX_WAIT_MS);
    await ext.storage.local.set({ [StorageKey.STEAM_BLOCKED_UNTIL]: { until: Date.now() + wait, strikes } });
  } catch {
    /* never let bookkeeping break a request */
  }
}

export function steamHttpError(label: string, status: number): Error {
  if (status === 401 || status === 403) {
    return new Error(`${label} rejected (HTTP ${status}) - token expired or blocked, log in to Steam again`);
  }
  if (status === 429) return new Error(`${label} rate limited by Steam (HTTP 429), backing off`);
  return new Error(`${label} failed (HTTP ${status})`);
}
