import type { CartItem, Product } from "./types";
import { calcBundleDiscount, promoBase, opoLines } from "./bundles";
import { opoOddPairs } from "./one-plus-one";
import { cardDiscountEur } from "./card-discount";
import { bgShippingCost } from "./shipping-rules";

// Server-side price check for /api/order.
//
// The browser reports every unit price and the totals; the server used to take them on
// trust, so a stale tab (old prices) or a tampered request was accepted at whatever it
// claimed. This re-checks what the catalog knows: each line's unit price must equal the
// catalog price for its slug, and the goods subtotal is recomputed from the catalog.
//
// Discounts are re-derived too, never taken as reported (since the 2026-09-27 sale):
//   • `discount` (sets / bundles) must equal calcBundleDiscount over the catalog
//     products — a set with a sale item earns nothing (no stacking);
//   • `promoDiscount` must equal the code's rate × the full-price items after their set
//     discounts (promoBase) — sale items never get a promo discount (no stacking). The
//     caller looks the rate up in the database (lib/promo.ts) and passes it in; a promo
//     discount without a valid rate fails.
//   • `cardDiscount` (5% of the goods after the set discounts, max €25, card orders only, never with a promo code) is re-derived from
//     lib/card-discount.ts: the browser's number must match, and a cash-on-delivery order must carry none.
// Shipping is only checked for being non-negative. Everything must add up exactly:
//   catalogSubtotal − discount − promoDiscount = subtotal
//   subtotal − cardDiscount + shipping.cost    = total
// Shipping is re-derived too (lib/shipping-rules.ts: a flat EUR 5 per order since 01.12.2026, office or address),
// the same for cash on delivery and for card.
// Anything else fails, and the caller answers 409 so the customer reloads.

const EPS = 0.01; // one cent — the client's own amounts are 2-decimal, float noise is ~1e-14
const ROUNDING = 0.015; // re-derived amounts: the client rounds with toFixed(2), we with Math.round

export type OrderPricing =
  | {
      ok: true;
      catalogSubtotal: number; // Σ catalog price × qty, before any discount
      subtotal: number;        // goods after bundle + promo discounts (before the card discount)
      cardDiscount: number;    // 5% off for paying by card (0 for cash on delivery / with a promo code)
      shippingCost: number;
      total: number;           // amount to collect — the value to report to Meta
    }
  | { ok: false; reason: string };

const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
const round2 = (n: number) => Math.round(n * 100) / 100;

export function validateOrderPricing(
  order: Record<string, unknown>,
  findProduct: (slug: string) => Product | undefined,
  opts: { promoRate?: number | null; card?: boolean } = {},
): OrderPricing {
  const items = order.items;
  if (!Array.isArray(items) || items.length === 0) return { ok: false, reason: "no items" };

  let catalogSubtotal = 0;
  const lines: CartItem[] = []; // catalog products, for re-deriving the discounts
  for (const raw of items) {
    const it = (raw ?? {}) as Record<string, unknown>;
    const slug = typeof it.slug === "string" ? it.slug : "";
    const product = slug ? findProduct(slug) : undefined;
    if (!product) return { ok: false, reason: `unknown item "${slug}"` };

    // Same precedence as the stock guard (quantity, then qty); if both are sent they must agree.
    const q = num(it.quantity ?? it.qty ?? 1);
    const qAlt = it.quantity != null && it.qty != null ? num(it.qty) : q;
    if (q === null || !Number.isInteger(q) || q < 1 || qAlt !== q) {
      return { ok: false, reason: `bad quantity for ${slug}` };
    }

    const unit = num(it.price);
    if (unit === null || Math.abs(unit - product.price) >= EPS / 2) {
      return { ok: false, reason: `price mismatch for ${slug}: client ${String(it.price)}, catalog ${product.price}` };
    }
    catalogSubtotal += product.price * q;
    lines.push({ product, quantity: q });
  }

  // A group sold only in twos (Yachting, 2 for €99 - lib/one-plus-one.ts): an odd number of its items is refused.
  const odd = opoOddPairs(opoLines(lines));
  if (odd.length > 0) return { ok: false, reason: `pairs only: ${odd[0].id}` };

  const bundleDiscount = order.discount == null ? 0 : num(order.discount);
  const promoDiscount = order.promoDiscount == null ? 0 : num(order.promoDiscount);
  if (bundleDiscount === null || promoDiscount === null || bundleDiscount < 0 || promoDiscount < 0) {
    return { ok: false, reason: "bad discount amount" };
  }
  if (bundleDiscount + promoDiscount > catalogSubtotal + EPS) {
    return { ok: false, reason: "discounts exceed the catalog subtotal" };
  }

  // Set discount — re-derived from the catalog; sets with a sale item earn nothing.
  const expectedSet = calcBundleDiscount(lines).totalDiscount;
  if (Math.abs(bundleDiscount - expectedSet) > ROUNDING) {
    return { ok: false, reason: `set discount mismatch: client ${bundleDiscount}, expected ${round2(expectedSet)}` };
  }
  // Promo discount — the code's real rate on full-price items only.
  if (promoDiscount > 0) {
    if (typeof opts.promoRate !== "number") return { ok: false, reason: "promo discount without a valid code" };
    const expectedPromo = round2(promoBase(lines, expectedSet) * opts.promoRate);
    if (Math.abs(promoDiscount - expectedPromo) > ROUNDING) {
      return { ok: false, reason: `promo discount mismatch: client ${promoDiscount}, expected ${expectedPromo}` };
    }
  }

  // Card discount — only for a card order, only without a promo code, always the server's own figure.
  const expectedCard = opts.card ? cardDiscountEur(catalogSubtotal - expectedSet, promoDiscount) : 0;
  const cardDiscount = order.cardDiscount == null ? 0 : num(order.cardDiscount);
  if (cardDiscount === null || cardDiscount < 0 || Math.abs(cardDiscount - expectedCard) > ROUNDING) {
    return { ok: false, reason: `card discount mismatch: client ${String(order.cardDiscount)}, expected ${expectedCard}` };
  }

  const subtotal = num(order.subtotal);
  if (subtotal === null || Math.abs(catalogSubtotal - bundleDiscount - promoDiscount - subtotal) > EPS) {
    return { ok: false, reason: `subtotal mismatch: client ${String(order.subtotal)}, catalog-based ${round2(catalogSubtotal - bundleDiscount - promoDiscount)}` };
  }

  const shipping = (order.shipping ?? {}) as Record<string, unknown>;
  const shippingCost = num(shipping.cost);
  if (shippingCost === null || shippingCost < 0) return { ok: false, reason: "bad shipping cost" };
  const expectedShipping = bgShippingCost(catalogSubtotal - bundleDiscount, shipping.courier);
  if (Math.abs(shippingCost - expectedShipping) > EPS) {
    return { ok: false, reason: `shipping mismatch: client ${String(shipping.cost)}, expected ${expectedShipping} (${String(shipping.courier)})` };
  }

  const total = num(order.total);
  if (total === null || Math.abs(subtotal - expectedCard + shippingCost - total) > EPS) {
    return { ok: false, reason: `total mismatch: client ${String(order.total)}, expected ${round2(subtotal - expectedCard + shippingCost)}` };
  }

  return {
    ok: true,
    catalogSubtotal: round2(catalogSubtotal),
    subtotal: round2(catalogSubtotal - bundleDiscount - promoDiscount),
    cardDiscount: round2(expectedCard),
    shippingCost: round2(expectedShipping),
    total: round2(catalogSubtotal - bundleDiscount - promoDiscount - expectedCard + expectedShipping),
  };
}
