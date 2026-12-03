// Firefox MV2: the `chrome.*` namespace is callback-only (a call without a callback returns undefined, so
// `await chrome.storage.local.get(...)` yields undefined). `browser.*` is promise-based there. Chrome has no
// `browser` global, so this falls back to `chrome`, whose MV3 APIs already return promises.
// Resolved on every access (not once at import) so tests that stub `chrome` keep working.
export const ext: typeof chrome = new Proxy({} as typeof chrome, {
  get: (_t, key) => ((globalThis as any).browser ?? (globalThis as any).chrome)[key],
});
