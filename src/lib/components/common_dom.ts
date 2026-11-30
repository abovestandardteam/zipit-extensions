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
export const CARD =
  "background:#1b1b1b;border-radius:4px;color:#fff;font-family:'Motiva Sans',Arial,sans-serif;padding:12px 16px;";
