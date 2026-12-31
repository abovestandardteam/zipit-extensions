// "Sell on Zipit" popup: Buy Now / Auction, price, visibility, confirm and success screens.
import { ZIPIT_GRADIENT, el, sendMessage, zipitLogo } from "../common_dom";
import type { AuctionType, Listing, ListingType, Quote, Result, SelectedItem } from "../../types/listing";
import {
  AUCTION_DAYS, MAX_PERCENT, auctionEnd, earnings, formatEur, isValidPrice, parsePrice, percentOf, priceAt, priceLabel,
} from "../../utils/listing_price";

const HOST_ID = "zipit-list-modal";
const FONT = "'Motiva Sans',Arial,sans-serif";

const CSS = `
*{box-sizing:border-box}
.backdrop{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.65);backdrop-filter:blur(4px);font:14px ${FONT};color:#fff}
.card{position:relative;width:480px;max-width:100%;max-height:100%;overflow:auto;padding:22px;background:#130f22;border:1px solid #2f2750;border-radius:12px}
.head{display:flex;align-items:center;gap:16px;margin-bottom:18px}
.logo{display:flex;align-items:center;justify-content:center;width:40px;height:40px;border-radius:50%;background:${ZIPIT_GRADIENT};flex:none}
h2{margin:0 0 4px;font-size:20px;font-weight:600}
.muted{color:#a49fb8}.small{font-size:13px}
a{color:#b48cff;text-decoration:none}a:hover{text-decoration:underline}
button{font:600 14px ${FONT};color:#a49fb8;background:#211a38;border:0;border-radius:6px;padding:12px;cursor:pointer}
button:disabled{opacity:.5;cursor:default}
button.on,button.primary{color:#fff;background:${ZIPIT_GRADIENT}}
button:focus-visible,input:focus-visible,a:focus-visible{outline:2px solid #b48cff;outline-offset:2px}
.x{position:absolute;top:18px;right:18px;padding:6px 10px;background:none;color:#fff;font-size:20px;line-height:1}
.tabs{display:flex;gap:24px;margin-bottom:4px;border-bottom:1px solid #2f2750}.tabs button,.tabs button.on{padding:10px 2px;background:none;border-radius:0;border-bottom:3px solid transparent}.tabs button.on{border-color:#8b2bff}
.cols{display:flex;gap:12px}.cols>*{flex:1}
.row{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:14px}
.price{display:flex;align-items:center;gap:8px;margin-top:8px;padding:0 16px;background:#1c1631;border-radius:6px;font-size:20px}
.price input{flex:1;min-width:0;padding:13px 0;background:none;border:0;outline:0;color:#fff;font:600 20px ${FONT}}
input[type=range]{width:100%;margin:14px 0 4px;accent-color:#8b2bff}
.chips{display:flex;gap:6px}.chips button{padding:8px 12px;font-size:13px}
.days{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}.days button{padding:10px}
.label{margin:14px 0 8px}
.terms{display:flex;align-items:center;gap:8px;margin-top:16px;cursor:pointer}.terms input{width:16px;height:16px;margin:0;accent-color:#8b2bff}
.total{margin-top:12px;padding-top:12px;border-top:1px solid #2f2750;font-size:20px}
.error{min-height:18px;margin:12px 0 8px;color:#ff7b7d}
.good{color:#4ade80}.wide{width:100%}
.confirm{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.7)}
.confirm .card{width:320px;text-align:center}
.congrats{margin:0 0 14px;font-size:16px}
.receipt{padding:2px 16px 16px;background:#1c1631;border-left:3px solid #8b2bff;border-radius:4px}
.actions{margin-top:18px}
a.button{padding:12px;border-radius:6px;text-align:center;color:#fff;font-weight:600;background:${ZIPIT_GRADIENT}}
.foot{margin-top:16px;text-align:center}
`;

export function openListItemModal(item: SelectedItem, shopId: string | null, onListed: (listing: Listing, siteUrl: string) => void) {
  document.getElementById(HOST_ID)?.remove();
  const host = el("div", { id: HOST_ID, style: "position:fixed;inset:0;z-index:99999;" });
  const root = host.attachShadow({ mode: "open" });
  const card = el("div", { className: "card" });
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-modal", "true");
  card.setAttribute("aria-label", "Sell on Zipit");
  const backdrop = el("div", { className: "backdrop" }, card);
  root.append(el("style", { textContent: CSS }), backdrop);

  let confirmBox: HTMLElement | null = null;
  let busy = false;
  const closeConfirm = () => {
    confirmBox?.remove();
    confirmBox = null;
  };
  const close = () => {
    if (busy) return; // the result of a listing being created must be seen
    document.removeEventListener("keydown", onKey, true);
    host.remove();
  };
  function onKey(e: KeyboardEvent) {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    if (confirmBox && !busy) closeConfirm();
    else close();
  }
  document.addEventListener("keydown", onKey, true);
  // Steam's own shortcuts must not react to typing in the popup.
  host.addEventListener("keydown", (e) => e.key !== "Escape" && e.stopPropagation());

  const link = (href: string, text: string) => el("a", { href, target: "_blank", rel: "noopener", textContent: text });
  const searchUrl = (site: string) => `${site}/market?search=${encodeURIComponent(item.name)}`;
  const header = (title: string) => [
    el("button", { type: "button", className: "x", textContent: "✕", ariaLabel: "Close", onclick: close }),
    el(
      "div",
      { className: "head" },
      el("div", { className: "logo" }, zipitLogo(20)),
      el("div", {}, el("h2", {}, title), el("div", { className: "muted small" }, item.name))
    ),
  ];

  function showMessage(text: string, action?: HTMLElement) {
    card.replaceChildren(...header("Sell on Zipit"), el("p", {}, text), ...(action ? [action] : []));
  }

  function failureLink(res: { siteUrl: string; code?: string }): HTMLElement | undefined {
    if (res.code === "NOT_CONNECTED") return link(`${res.siteUrl}/inventory`, "Open Zipit inventory");
    if (res.code === "SETUP_REQUIRED") return link(`${res.siteUrl}/settings`, "Open Zipit settings");
    return undefined;
  }
  const failureText = (res: { error: string; code?: string }) =>
    res.code === "NOT_CONNECTED" ? "Connect to Zipit first: log in to Zipit, open your Zipit inventory page, then come back and try again." : res.error;

  function showForm(quote: Quote, site: string) {
    let type: ListingType = "buy_now";
    let isPrivate = false;
    let auctionType: AuctionType = "regular";
    let days = 1;
    const recommended = quote.recommended_price_cents;

    /** Buttons of which one is active. */
    function choice<T>(options: [string, T][], className: string, get: () => T, set: (v: T) => void) {
      const buttons = options.map(([text, value]) =>
        el("button", { type: "button", textContent: text, onclick: () => (set(value), update()) })
      );
      const paint = () =>
        buttons.forEach((b, i) => {
          const on = options[i][1] === get();
          b.className = on ? "on" : "";
          b.setAttribute("aria-pressed", String(on));
        });
      return { node: el("div", { className }, ...buttons), paint };
    }
    const tabs = choice<ListingType>([["Fixed price", "buy_now"], ["Auction", "auction"]], "tabs", () => type, (v) => (type = v));
    const visibility = choice([["Public", false], ["Private", true]], "chips", () => isPrivate, (v) => (isPrivate = v));
    const duration = choice(
      AUCTION_DAYS.map((d) => [`${d} Day${d > 1 ? "s" : ""}`, d] as [string, number]), "days", () => days, (v) => (days = v)
    );
    const auctionTypes = choice<AuctionType>(
      [["Regular (up to 8 days)", "regular"], ["Lightning (60 mins)", "lighting"]], "cols", () => auctionType, (v) => (auctionType = v)
    );

    const price = el("input", { type: "text", inputMode: "decimal", placeholder: "0.00", ariaLabel: "Price in EUR" });
    if (recommended) price.value = (recommended / 100).toFixed(2);
    const slider = el("input", { type: "range", min: "1", max: String(MAX_PERCENT), ariaLabel: "Percent of the average market price" });
    const label = el("span");
    const percent = el("span");
    const subtotal = el("span");
    const fee = el("span");
    const total = el("b");
    const error = el("div", { className: "error" });
    error.setAttribute("role", "alert");
    const submit = el("button", { type: "button", className: "primary wide" });
    const daysBox = el("div", {}, el("div", { className: "label muted" }, "Time"), duration.node);
    const endsOn = el("span");
    const auctionBox = el(
      "div",
      {},
      el("div", { className: "label muted" }, "Type"),
      auctionTypes.node,
      daysBox,
      el("div", { className: "row" }, el("span", { className: "muted" }, "Listing will end on"), endsOn)
    );
    // Auctions are always public, like on the site.
    const visibilityRow = el("div", { className: "row" }, el("span", { className: "muted" }, "Visibility"), visibility.node);
    const terms = el("input", { type: "checkbox" });
    const termsRow = el(
      "label",
      { className: "terms" },
      terms,
      el("span", {}, "I accept the ", link(`${site}/terms`, "terms"), " and confirm that I want to sell this item.")
    );
    const priceTitle = el("span", { className: "muted" });

    function update() {
      tabs.paint();
      visibility.paint();
      duration.paint();
      auctionTypes.paint();
      const auction = type === "auction";
      auctionBox.style.display = auction ? "" : "none";
      visibilityRow.style.display = auction ? "none" : "";
      daysBox.style.display = auctionType === "regular" ? "" : "none";
      endsOn.textContent = auctionEnd(auctionType, days);
      submit.textContent = "Create listing";
      priceTitle.textContent =
        auction ? "Starting price" : "Price";

      const cents = parsePrice(price.value);
      const valid = isValidPrice(cents);
      submit.disabled = !valid || !terms.checked;
      error.replaceChildren(price.value && !valid ? "Enter a price between €0.01 and €1,000,000." : "");
      const sum = earnings(valid ? cents : 0, quote.fee_percent);
      subtotal.textContent = formatEur(valid ? cents : 0);
      fee.textContent = `-${formatEur(sum.fee)}`;
      total.textContent = formatEur(sum.total);
      if (recommended) {
        const p = valid ? percentOf(cents, recommended) : 0;
        const l = priceLabel(p);
        if (root.activeElement !== slider) slider.value = String(p);
        percent.textContent = valid ? `${p}% of average` : "";
        label.textContent = valid ? l.text : "";
        label.className = l.good ? "good" : "muted";
      }
    }
    price.oninput = terms.onchange = update;
    slider.oninput = () => {
      price.value = (priceAt(Number(slider.value), recommended!) / 100).toFixed(2);
      update();
    };

    async function create(yes: HTMLButtonElement) {
      const cents = parsePrice(price.value);
      if (busy || !isValidPrice(cents)) return;
      busy = true;
      const buttons = confirmBox!.querySelectorAll("button");
      buttons.forEach((b) => (b.disabled = true));
      yes.textContent = "Creating...";
      const res = await sendMessage<Result<{ listing: Listing }>>({
        type: "ZIPIT_LIST_ITEM",
        request: {
          asset_id: item.assetId, type, price_cents: cents, private: type === "buy_now" && isPrivate,
          ...(type === "auction" ? { auction_type: auctionType } : {}),
          ...(type === "auction" && auctionType === "regular" ? { duration_days: days } : {}),
        },
      });
      busy = false;
      closeConfirm();
      if (!res?.ok) {
        const action = res && failureLink(res);
        error.replaceChildren(res ? failureText(res) : "The extension did not answer. Reload the page and try again.", ...(action ? [" ", action] : []));
        return;
      }
      onListed(res.listing, res.siteUrl);
      showSuccess(res.listing, res.siteUrl, type === "auction" ? auctionEnd(auctionType, days) : null);
    }

    submit.onclick = () => {
      const yes = el("button", { type: "button", className: "primary", textContent: "Create listing", onclick: () => create(yes) });
      const cents = parsePrice(price.value)!;
      confirmBox = el(
        "div",
        { className: "confirm" },
        el(
          "div",
          { className: "card" },
          el("h2", {}, "Check your listing"),
          el("p", { className: "muted" }, `${item.name} ${type === "auction" ? "as an auction from" : "for"} ${formatEur(cents)}`),
          el("div", { className: "cols" }, el("button", { type: "button", textContent: "Go back", onclick: closeConfirm }), yes)
        )
      );
      backdrop.append(confirmBox);
      yes.focus();
    };

    const line = (name: string, value: Node, className = "row") => el("div", { className }, el("span", { className: "muted" }, name), value);
    card.replaceChildren(
      ...header("Sell on Zipit"),
      tabs.node,
      el("div", { className: "row" }, priceTitle, recommended ? el("span", {}, `Average market price ${formatEur(recommended)}`) : ""),
      el("label", { className: "price" }, el("span", { className: "muted" }, "€"), price),
      ...(recommended ? [slider, el("div", { className: "row", style: "margin-top:4px" }, label, percent)] : []),
      visibilityRow,
      auctionBox,
      line("Listed price", subtotal),
      line(`Commission (${quote.fee_percent}%)`, fee),
      line("Your earnings", total, "row total"),
      termsRow,
      error,
      submit,
      el("div", { className: "foot small" }, link(searchUrl(site), "See similar items on the market"))
    );
    update();
    price.focus();
  }

  function showSuccess(listing: Listing, site: string, ends: string | null) {
    const url = `${site}/market/${encodeURIComponent(listing.listing_id)}`;
    const copy = el("button", { type: "button", textContent: "Copy link" });
    copy.onclick = () =>
      navigator.clipboard.writeText(url).then(
        () => (copy.textContent = "Link copied"),
        () => (copy.textContent = "Could not copy")
      );
    const open = link(url, "Open listing");
    open.className = "button";
    const fact = (name: string, value: string) => el("div", { className: "row" }, el("span", { className: "muted" }, name), el("span", {}, value));
    card.replaceChildren(
      ...header("Congratulations!"),
      el("p", { className: "congrats" }, listing.type === "auction" ? "Your auction is now live on Zipit." : "Your item is now for sale on Zipit."),
      el(
        "div",
        { className: "receipt" },
        fact(listing.type === "auction" ? "Starting price" : "Listed price", formatEur(listing.price_cents)),
        fact("Sold as", listing.type === "auction" ? "Auction" : "Fixed price"),
        ends ? fact("Ends on", ends) : fact("Who can see it", listing.private ? "Only people with the link" : "Everyone on the market")
      ),
      el("div", { className: "cols actions" }, copy, open),
      el(
        "div",
        { className: "foot small" },
        shopId ? link(`${site}/shop/${encodeURIComponent(shopId)}`, "Go to my shop") : link(`${site}/inventory`, "Go to my Zipit inventory")
      )
    );
  }

  showMessage("Loading price...");
  document.body.appendChild(host);
  sendMessage<Result<Quote>>({ type: "ZIPIT_GET_QUOTE", asset_id: item.assetId }).then((res) => {
    if (!host.isConnected) return;
    if (!res?.ok) return showMessage(res ? failureText(res) : "The extension did not answer. Reload the page and try again.", res && failureLink(res));
    if (res.listing) {
      onListed(res.listing, res.siteUrl);
      return showMessage(
        `This item is already listed for ${formatEur(res.listing.price_cents)}.`,
        link(`${res.siteUrl}/market/${encodeURIComponent(res.listing.listing_id)}`, "Open listing")
      );
    }
    showForm(res, res.siteUrl);
  });
}
