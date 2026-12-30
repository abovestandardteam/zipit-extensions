// The one-time browser popup "Read and change your data on all steampowered.com sites" behind the Enable button.
const ORIGINS = ["*://*.steampowered.com/*"];

/** Firefox grants its Steam hosts at install, so only the Chrome manifest lists this as optional. */
const isOptional = () => {
  const optional: string[] = (chrome.runtime.getManifest() as any).optional_host_permissions ?? [];
  return optional.indexOf(ORIGINS[0]) !== -1;
};

export const hasSteamPermission = (): Promise<boolean> =>
  isOptional() ? chrome.permissions.contains({ origins: ORIGINS }) : Promise.resolve(true);

/**
 * Must be the first thing done for the user's click: after any await Chrome no longer counts it as a click
 * and refuses to show the popup. Resolves true without a popup when already granted.
 */
export const requestSteamPermission = (): Promise<boolean> =>
  isOptional() ? chrome.permissions.request({ origins: ORIGINS }) : Promise.resolve(true);
