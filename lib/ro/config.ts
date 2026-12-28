import { PREPAYMENT_THRESHOLD_EUR } from "@/lib/price";
import type { ProductCategory } from "@/lib/types";
import { opoGroupOf, type OnePlusOneGroup } from "@/lib/one-plus-one";

// Romania market (the whole catalogue: watches, jewellery, crocodile leather goods, sets). ONE place for the market's facts, so the
// pages, the checkout and the e-mails can't drift apart. Values marked PROVISIONAL are assumptions until the
// courier is chosen (see "Lorenzo Ricci private/romania-test/curieri-si-ramburs.md") - change them here only.

export const RO_BASE_PATH = "/ro";

// Owner's rate: 1 EUR = 5.25 RON. Prices are rounded to whole lei (display and charge), see ronPrice().
export const EUR_RON = 5.25;

// Romanians see the whole catalogue (owner, 2026-10-14). PAYMENT: card only, online through Stripe (owner, 25.10.2026) - there is
// NO cash on delivery ("ramburs") in Romania; /api/order-ro refuses any other payment method. Goods from EUR 1500 up (lib/price.ts
// PREPAYMENT_THRESHOLD_EUR, e.g. the bag "Milano Avorio") are sold on advance payment arranged directly with the shop, like in Bulgaria.

// DELIVERY TERMS - confirmed by the owner on 2026-10-14: free from 315 lei (EUR 60 x 5.25), 46 lei below it, 2-4 working days.
export const RO_FREE_SHIPPING_EUR = 60;                                 // same threshold as Bulgaria
export const RO_FREE_SHIPPING_RON = Math.round(RO_FREE_SHIPPING_EUR * EUR_RON); // 315
export const RO_SHIPPING_FEE_RON = 46;                                  // flat delivery fee under the threshold
export const RO_DELIVERY_DAYS = "2–4";                                  // working days after dispatch
// The two delivery choices at checkout. The strings are the contract with /api/order-ro and are saved as orders.shipping_method;
// the office choice has the same price as delivery to the address (free from 315 lei, else 46 lei) and a hand-typed office address.
export const RO_SHIPPING_HOME = "Livrare la domiciliu";
export const RO_SHIPPING_OFFICE = "Livrare la locker sau biroul Speedy";
/** The same choice as the Romanian shop saved it while the courier was still Econt: such orders (and a stale checkout tab) still count as "office". */
export const RO_SHIPPING_OFFICE_LEGACY = "Livrare la biroul Econt";
export const isRoOfficeMethod = (m: unknown): boolean => m === RO_SHIPPING_OFFICE || m === RO_SHIPPING_OFFICE_LEGACY;
export const RO_COURIER_LABEL = "Speedy";                                   // the courier of the Romanian shop (owner, 17.10.2026)
/** Speedy's public tracking page for an AWB (speedy.ro is not Speedy's site). Used when staff leave the panel's link field empty. */
export const roTrackUrl = (awb: string): string =>
  `https://www.speedy.bg/en/track-shipment?shipmentNumber=${encodeURIComponent(String(awb).replace(/\s+/g, ""))}`;
/** The one delivery-time wording of the Romanian shop (the Bulgarian one: "Доставка за 1–2 работни дни с Еконт"). */
export const RO_DELIVERY_TEXT = `Livrare în ${RO_DELIVERY_DAYS} zile lucrătoare cu ${RO_COURIER_LABEL}`;
export const RO_RETURN_DAYS = 14;                                       // legal right of withdrawal (EU)

export const RO_CURRENCY = "RON";

// Pure helpers live here (not in catalog.ts): client components import this file, and catalog.ts pulls in the whole
// Bulgarian catalog plus the Romanian text overlay.

/** Every catalogue product is sold in Romania (kept as a function so callers do not change). */
export const roEligible = (_p?: { category: string; price: number }): boolean => true; // eslint-disable-line @typescript-eslint/no-unused-vars

/** Needs prepayment (EUR 1500 and up): not sold through the card checkout, the customer arranges payment with the shop. */
export const roNeedsPrepayment = (p: { price: number }): boolean => p.price >= PREPAYMENT_THRESHOLD_EUR;

/** Whole lei for a product whose EUR price may already carry a price override (applyOverride). */
export const ronOf = (p: { price: number; roPriceEur?: number }): number => ronPrice(p.roPriceEur ?? p.price);

/**
 * The crossed-out price in lei while the product is on sale in Bulgaria (originalPrice above price): the same sale, the
 * same old price, converted and rounded to whole lei. undefined when not on sale (or when rounding made them equal).
 */
export const ronOriginalOf = (p: { price: number; originalPrice?: number; roPriceEur?: number }): number | undefined =>
  typeof p.originalPrice === "number" && p.originalPrice > p.price && ronPrice(p.originalPrice) > ronOf(p)
    ? ronPrice(p.originalPrice)
    : undefined;

export const RO_CATEGORY_LABEL: Record<ProductCategory, string> = {
  watches: "Ceasuri",
  wallets: "Portofele",
  cardholders: "Port-carduri",
  bags: "Genți",
  jewellery: "Bijuterii",
};

/** EUR base price -> whole lei (the displayed AND collected amount for the Romania test). */
export function ronPrice(eur: number): number { return Math.round(eur * EUR_RON); }

/** The "Livrare gratuită" badge (product page and cards): the product alone, in whole lei as shown, reaches the free-delivery threshold. */
export const roShipsFree = (p: { price: number }): boolean => ronOf(p) >= RO_FREE_SHIPPING_RON;

export const fmtRON = (ron: number): string =>
  `${ron.toLocaleString("ro-RO", { minimumFractionDigits: 0, maximumFractionDigits: 2 })} lei`;

/** A 1+1 group's fixed price as the Romanian site writes it ("341 lei"). */
export const opoPriceRo = (g: OnePlusOneGroup): string => fmtRON(ronPrice(g.fixedPrice ?? g.fromPrice ?? 0)); // fixed price, or a group's cheapest pair

/** The 1+1 line under a Romanian price (lib/one-plus-one.ts), in lei: "2 port-carduri pentru 341 lei – 170,50 lei bucata. ..." */
export function opoPriceLineRo(slug: string): string | null {
  const g = opoGroupOf(slug, undefined, "ro");
  if (!g) return null;
  if (typeof g.fixedPrice !== "number") return g.text.ro.line({ one: "", half: "" }); // no fixed price: the plain line
  const one = ronPrice(g.fixedPrice);
  const half = (one / 2).toLocaleString("ro-RO", { minimumFractionDigits: Number.isInteger(one / 2) ? 0 : 2, maximumFractionDigits: 2 });
  return g.text.ro.line({ one: fmtRON(one), half: `${half} lei` });
}
