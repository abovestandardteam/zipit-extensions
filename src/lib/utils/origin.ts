// Only the Zipit sites (and local dev) may ask the extension for Steam data.
export function isTrustedOrigin(origin?: string): boolean {
  if (!origin) return false;
  try {
    const { hostname, protocol } = new URL(origin);
    return (
      (protocol === "https:" && (hostname === "zipit.gg" || hostname.endsWith(".zipit.gg"))) ||
      origin === "http://localhost:3000"
    );
  } catch {
    return false;
  }
}
