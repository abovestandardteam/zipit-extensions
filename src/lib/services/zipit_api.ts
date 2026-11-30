import { ZipitEnv, apiUrl, getActiveEnv } from "../../environment";

// Calls the Zipit backend (live or staging, see environment.ts) with the user's Zipit login cookie.
export async function zipitFetch<T = any>(path: string, init: RequestInit = {}, env?: ZipitEnv): Promise<T> {
  const base = apiUrl(env ?? (await getActiveEnv()));
  const resp = await fetch(`${base}${path}`, {
    credentials: "include",
    ...init,
    headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
  if (!resp.ok) throw new Error(`Zipit API ${path} failed (HTTP ${resp.status})`);
  return (await resp.json()) as T;
}

export const zipitPost = <T = any>(path: string, body: unknown, env?: ZipitEnv) =>
  zipitFetch<T>(path, { method: "POST", body: JSON.stringify(body) }, env);
