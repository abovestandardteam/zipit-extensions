import { ZipitEnv, apiUrl, getActiveEnv, isStagingBuild } from "../../environment";
import { StorageKey } from "../storage/keys";
import { ext } from "../ext";

/** `code` is the backend's error code, or NOT_CONNECTED when there is no (valid) Zipit token. */
export class ZipitApiError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    Object.setPrototypeOf(this, ZipitApiError.prototype); // needed for instanceof with target es5
    this.code = code;
  }
}

/** False after a logout on the site, and until the site has handed over a token for the first time. */
export async function hasZipitToken(): Promise<boolean> {
  const s = await ext.storage.local.get(StorageKey.ZIPIT_AUTH_TOKEN);
  return !!s[StorageKey.ZIPIT_AUTH_TOKEN];
}

// Calls the Zipit backend (live or staging, see environment.ts).
// Auth: a bearer token minted by the site (POST /extension/issue-token) and
// handed to the extension on the {ping:true} handshake - NOT the site's own
// login cookie. That cookie is set by the site's own JS, not a server-managed
// session, and isn't reliably sent by a fetch from the extension's background
// worker (a different origin from the site's). See BACKEND_API.md section 3.
export async function zipitFetch<T = any>(path: string, init: RequestInit = {}, env?: ZipitEnv): Promise<T> {
  const base = apiUrl(env ?? (await getActiveEnv()));
  const { [StorageKey.ZIPIT_AUTH_TOKEN]: token } = await ext.storage.local.get(StorageKey.ZIPIT_AUTH_TOKEN);
  if (!token) throw new ZipitApiError("No Zipit auth token - the site hasn't pinged the extension yet.", "NOT_CONNECTED");

  const resp = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(init.headers ?? {}),
    },
  });
  if (!resp.ok) {
    const body = await resp.json().catch(() => null);
    if (!body?.error) {
      // Not one of our own answers. The backend turns every crash into a 404 with the reason in `message`.
      const details = `HTTP ${resp.status} from ${base}${path}: ${body?.message || "no message"}`;
      console.error("Zipit API failed:", details);
      if (resp.status !== 401) {
        throw new ZipitApiError(`Something went wrong on Zipit. Please try again.${isStagingBuild() ? ` [${details}]` : ""}`);
      }
    }
    throw new ZipitApiError(body?.error || "Not logged in to Zipit.", resp.status === 401 ? "NOT_CONNECTED" : body?.code);
  }
  return (await resp.json()) as T;
}

export const zipitPost = <T = any>(path: string, body: unknown, env?: ZipitEnv) =>
  zipitFetch<T>(path, { method: "POST", body: JSON.stringify(body) }, env);
