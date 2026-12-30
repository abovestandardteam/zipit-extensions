// Tiny DOM helpers shared by the injected components (no framework, styles scoped in a shadow root).
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<Omit<HTMLElementTagNameMap[K], "style">> & { style?: string } = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  const { style, ...rest } = props as any;
  Object.assign(node, rest);
  if (style) node.setAttribute("style", style);
  node.append(...children);
  return node;
}

export function sendMessage<T = any>(message: object): Promise<T> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (res) => {
      resolve(chrome.runtime.lastError ? ({ ok: false, error: chrome.runtime.lastError.message } as any) : res);
    });
  });
}

export const GREEN_BUTTON =
  "background:linear-gradient(#a4d007,#536904);color:#fff;border:0;border-radius:2px;padding:4px 14px;cursor:pointer;font-size:12px;";
export const ZIPIT_GRADIENT = "linear-gradient(90deg,#7000ff,#ab2ffe)";
export const ZIPIT_BUTTON =
  `display:inline-flex;align-items:center;gap:8px;background:${ZIPIT_GRADIENT};color:#fff;border:0;border-radius:4px;` +
  "padding:7px 14px;cursor:pointer;font:500 13px 'Motiva Sans',Arial,sans-serif;text-decoration:none;";

/** The Zipit "Z" mark in white (path from public/img/zipit_logo.svg). */
export function zipitLogo(size: number): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 65 60");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  const path = document.createElementNS(ns, "path");
  path.setAttribute("fill", "#fff");
  path.setAttribute(
    "d",
    "M64.6 0V60H59.4L54.6 51.4H15L34.6 17.3H15L19.9 25.4L0 60V0H5.2L10 8.6H49.6L30 42.7H49.6L44.7 34.6L64.6 0Z"
  );
  svg.append(path);
  return svg;
}
export const CARD =
  "background:#1b1b1b;border-radius:4px;color:#fff;font-family:'Motiva Sans',Arial,sans-serif;padding:12px 16px;";
