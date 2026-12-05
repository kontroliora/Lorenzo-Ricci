// Who ships what (owner, 01.12.2026). ONE rule for every place that asks: panels, notifications, labels, duplicates, e-mails.
//
//   Деивид (group "partner", Еконт Ракитово 4640)      = every line of the NEW women's collection (lib/new-collection-products.ts,
//                                                        NEW_COLLECTION_SLUGS), gift lines included: Коко has no stock of them.
//   Коко   (group "fulfillment", Еконт Княжево 1164)  = everything else: watches, leather, cardholders, the OLD jewellery line
//                                                        (Diamante, Milano Forte/Twist, Signature, Aurelius, Grande Imperiale), even if
//                                                        it is for women.
// The rule is the product (its slug = its SKU family), never a "дамско" tag. An order with lines of both groups = TWO parcels.
//
// Money of each parcel (cash on delivery):
//   • its own lines at their order price, minus the discounts that belong to them: a set / 1+1 / "Допълнете визията" discount is
//     computed on each group's own lines (the women's 1+1 is always inside the new collection -> Деивид's parcel; the cardholders'
//     1+1 -> Коко's), a discount that only exists because of the mix is shared by value;
//   • the promo code and the card discount are shared by value;
//   • the €5 delivery is taken ONCE, in Коко's parcel (the second parcel costs the customer nothing, we pay it);
//   • the parts always add up to EXACTLY the order total: Коко's part is "total minus Деивид's part", never a second rounding;
//   • paid by card (Stripe / Revolut Pay) -> both parcels collect 0.
// Pure: no server imports (the panels, the e-mails and the tests all use it).

import { NEW_COLLECTION_SLUGS } from "./new-collection";
import { calcBundleDiscount } from "./bundles";
import { getCatalogProductBySlug } from "./products";
import { hasCardMoney } from "./payments";
import type { CartItem, Product } from "./types";

export type ShipGroupKey = "partner" | "fulfillment";
export const SHIP_GROUP_LABEL: Record<ShipGroupKey, string> = { partner: "Деивид (Ракитово)", fulfillment: "Коко (Княжево)" };

export type SplitLine = { slug?: string; sku?: string; name?: string; quantity?: number; qty?: number; price?: number; gift?: boolean; giftFor?: string; [k: string]: unknown };
export type SplitOrder = {
  items?: SplitLine[] | null;
  total?: number | string | null;
  shipping_cost?: number | string | null;
  source_site?: string | null;
  payment_method?: string | null;
  payment_status?: string | null;
  paid_at?: string | null;
  stripe_payment_intent?: string | null;
  stripe_session_id?: string | null;
};
export type ShipmentPart = {
  group: ShipGroupKey;
  items: SplitLine[];
  goods: number;        // the parcel's value after its discounts (what it is worth, even when paid by card)
  shipping: number;     // the delivery fee carried by this parcel (€5 on Коко's, 0 on the other)
  cod: number;          // to collect on delivery: goods + shipping, or 0 when paid by card
  mixed: boolean;       // the order has a second parcel
};

const qtyOf = (l: SplitLine) => Math.max(1, Number(l.quantity ?? l.qty ?? 1) || 1);
const round2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

/** The group of ONE line (paid or gift). */
export function lineGroup(l: SplitLine | null | undefined): ShipGroupKey {
  return l && typeof l.slug === "string" && NEW_COLLECTION_SLUGS.has(l.slug) ? "partner" : "fulfillment";
}

/** The groups an order needs, in the fixed order [fulfillment, partner]. CHRONOBG orders are one parcel of Коко's side. */
export function orderGroups(o: SplitOrder): ShipGroupKey[] {
  const lines = (o.items ?? []).filter(Boolean);
  if ((o.source_site ?? "lorenzo-ricci") === "chronobg" || !lines.length) return ["fulfillment"];
  const has = new Set(lines.map(lineGroup));
  return (["fulfillment", "partner"] as ShipGroupKey[]).filter((g) => has.has(g));
}
export const hasPartnerPart = (o: SplitOrder) => orderGroups(o).includes("partner");
export const hasFulfillmentPart = (o: SplitOrder) => orderGroups(o).includes("fulfillment");
export const isMixedOrder = (o: SplitOrder) => orderGroups(o).length === 2;

const cartOf = (lines: SplitLine[]): CartItem[] =>
  lines.filter((l) => !l.gift && typeof l.slug === "string").flatMap((l) => {
    const p = getCatalogProductBySlug(String(l.slug));
    // the price the customer was charged (the stored line), not today's catalogue price
    return p ? [{ product: { ...p, price: num(l.price) } as Product, quantity: qtyOf(l) }] : [];
  });
const goodsOf = (lines: SplitLine[]) => round2(lines.filter((l) => !l.gift).reduce((s, l) => s + num(l.price) * qtyOf(l), 0));
const setDiscount = (lines: SplitLine[]) => { try { return calcBundleDiscount(cartOf(lines)).totalDiscount; } catch { return 0; } };

/** The order as parcels. One group = one parcel with the whole total; two groups = two parcels whose amounts add up to the total. */
export function splitOrder(o: SplitOrder): ShipmentPart[] {
  const groups = orderGroups(o);
  const lines = (o.items ?? []).filter(Boolean);
  const total = round2(num(o.total));
  const shipping = Math.min(total, round2(num(o.shipping_cost)));
  const card = hasCardMoney(o as Parameters<typeof hasCardMoney>[0]);
  if (groups.length === 1) {
    return [{ group: groups[0], items: lines, goods: round2(total - shipping), shipping, cod: card ? 0 : total, mixed: false }];
  }
  const pLines = lines.filter((l) => lineGroup(l) === "partner"), fLines = lines.filter((l) => lineGroup(l) === "fulfillment");
  const cP = goodsOf(pLines), cF = goodsOf(fLines);
  const goodsTotal = round2(total - shipping);          // what the customer pays for the goods, after EVERY discount
  const allDiscount = Math.max(0, round2(cP + cF - goodsTotal));
  // discounts that belong to one side, each group computed on its own lines; what only the mix created is shared by value
  let aP = setDiscount(pLines), aF = setDiscount(fLines);
  const crossAndRest = allDiscount - aP - aF;
  if (crossAndRest < 0) {
    // the order got less than its lines would earn today (the offer ended, a hand-made order): scale both down, keep the ratio
    const k = aP + aF > 0 ? allDiscount / (aP + aF) : 0;
    aP *= k; aF *= k;
  }
  const rest = Math.max(0, allDiscount - aP - aF);        // promo code, card discount, mix-only sets: by each side's value
  const baseP = Math.max(0, cP - aP), baseF = Math.max(0, cF - aF);
  const restP = baseP + baseF > 0 ? rest * (baseP / (baseP + baseF)) : rest / 2;
  const goodsP = Math.min(goodsTotal, Math.max(0, round2(baseP - restP)));
  const goodsF = round2(goodsTotal - goodsP);           // the remainder: P + F = the order total, to the cent
  return [
    { group: "fulfillment", items: fLines, goods: goodsF, shipping, cod: card ? 0 : round2(goodsF + shipping), mixed: true },
    { group: "partner", items: pLines, goods: goodsP, shipping: 0, cod: card ? 0 : goodsP, mixed: true },
  ];
}

/** One group's parcel of the order (or null when that group has nothing in it). */
export function partOf(o: SplitOrder, group: ShipGroupKey): ShipmentPart | null {
  return splitOrder(o).find((p) => p.group === group) ?? null;
}

export const MIXED_NOTE = "Смесена поръчка — другата част се праща отделно";

// ── Who pays the delivery of a MIXED order (owner, 02.12.2026) ─────────────────────────────────────────────────────────────────────
// The customer pays the delivery ONCE. Before the labels are made Econt prices both parcels ("calculate", nothing is created): on the
// MORE expensive one the receiver pays the delivery, on the cheaper one we (the sender) pay it. Each label collects the goods of its
// parcel. Stored without a migration: the parcel where the CUSTOMER pays carries the order's delivery fee (order_shipments
// .shipping_amount = €5, cod_amount = goods + 5), the other carries 0 (cod_amount = goods). splitOrder() starts with Коко's; the label
// step may move it to Деивид's (lib/econt-shipping.ts decideMixedPayer). Paid by card: we pay both, nothing moves.
export const MIXED_BADGE = "СМЕСЕНА · 2 пратки";

/** The group whose parcel the RECEIVER pays: the more expensive one; a tie (or a missing price) = Коко's, as splitOrder starts. */
export function receiverGroupOf(prices: Partial<Record<ShipGroupKey, number | null | undefined>>): ShipGroupKey {
  const f = Number(prices.fulfillment), p = Number(prices.partner);
  if (!Number.isFinite(f) || !Number.isFinite(p)) return "fulfillment";
  return p > f + 0.004 ? "partner" : "fulfillment";
}

/** The parts with the delivery fee on `receiver`'s parcel (cod = goods + fee there, goods on the other). Card / one parcel: unchanged. */
export function withReceiver(parts: ShipmentPart[], receiver: ShipGroupKey): ShipmentPart[] {
  if (parts.length !== 2) return parts;
  const fee = round2(parts.reduce((s, p) => s + p.shipping, 0));
  const card = parts.every((p) => p.cod === 0) && parts.some((p) => p.goods + p.shipping > 0);
  if (card) return parts;
  return parts.map((p) => {
    const shipping = p.group === receiver ? fee : 0;
    return { ...p, shipping, cod: round2(p.goods + shipping) };
  });
}

/** On a mixed parcel: does the CUSTOMER pay its delivery in Econt? (the parcel carries the fee). One parcel: always (COD). */
export function customerPaysDelivery(parcel: { mixed?: boolean | null; shipping_amount?: number | string | null }): boolean {
  return !parcel.mixed || (Number(parcel.shipping_amount) || 0) > 0;
}

/**
 * "Безплатна доставка" ticked on a hand-made order / "Създай подобна" (owner, 05.12.2026): the ONLY case where WE pay the delivery
 * of a cash-on-delivery parcel (usually a piece our staff forgot to send: our mistake). Every other COD parcel: the customer pays.
 * Stored in orders.raw_payload ({ free_shipping: true }), which only the CHRONOBG ingest uses otherwise; never on a CHRONOBG order.
 */
export function freeShippingOf(o: { source_site?: string | null; is_manual?: boolean | null; raw_payload?: unknown }): boolean {
  if (o.source_site === "chronobg" || o.is_manual !== true) return false;
  const p = o.raw_payload as { free_shipping?: unknown } | null | undefined;
  return !!p && typeof p === "object" && p.free_shipping === true;
}
/** Does the CUSTOMER pay this parcel's delivery to Econt? No when the order has "Безплатна доставка"; else customerPaysDelivery. */
export function customerPaysFor(o: Parameters<typeof freeShippingOf>[0], parcel: Parameters<typeof customerPaysDelivery>[0]): boolean {
  return !freeShippingOf(o) && customerPaysDelivery(parcel);
}
