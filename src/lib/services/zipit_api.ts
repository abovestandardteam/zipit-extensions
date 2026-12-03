import { ZipitEnv, apiUrl, getActiveEnv } from "../../environment";
import { StorageKey } from "../storage/keys";
import { ext } from "../ext";

// Calls the Zipit backend (live or staging, see environment.ts).
// Auth: a bearer token minted by the site (POST /extension/issue-token) and
// handed to the extension on the {ping:true} handshake - NOT the site's own
// login cookie. That cookie is set by the site's own JS, not a server-managed
// session, and isn't reliably sent by a fetch from the extension's background
// worker (a different origin from the site's). See BACKEND_API.md section 3.
export async function zipitFetch<T = any>(path: string, init: RequestInit = {}, env?: ZipitEnv): Promise<T> {
  const base = apiUrl(env ?? (await getActiveEnv()));
  const { [StorageKey.ZIPIT_AUTH_TOKEN]: token } = await ext.storage.local.get(StorageKey.ZIPIT_AUTH_TOKEN);
  if (!token) throw new Error("No Zipit auth token - the site hasn't pinged the extension yet.");

  const resp = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(init.headers ?? {}),
    },
  });
  if (!resp.ok) throw new Error(`Zipit API ${path} failed (HTTP ${resp.status})`);
  return (await resp.json()) as T;
}

export const zipitPost = <T = any>(path: string, body: unknown, env?: ZipitEnv) =>
  zipitFetch<T>(path, { method: "POST", body: JSON.stringify(body) }, env);
