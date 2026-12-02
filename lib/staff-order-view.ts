// Коко / Деивид on a MIXED order (owner, 02.12.2026). Done on the server (orders page) before the order reaches the browser.
//  - The one who CALLS it (Деивид, lib/staff-scope.ts orderInScope) sees the WHOLE order - Коко's lines and amount too - so he confirms
//    all of it with the customer; the card also says which part ships from whom. Parcel buttons: only his own parcel.
//  - The other one (Коко) sees only HIS parcel (lines, goods, delivery, cash on delivery), read-only: "Деивид звъни".
// After the confirmation each one gets only his parcel in "За изпълнение" (lib/ship-today.ts). Pure: the page and npm run test:staff use it.
import { isMixedOrder, partOf, type ShipGroupKey, type SplitOrder } from "./shipment-split";
import { orderInScope, parcelGroupOf, type StaffGroup } from "./staff-scope";
import type { AdminOrder } from "./orders";

export type StaffPart = {
  other: string;        // who has the other parcel / who calls ("Коко", "Деивид")
  viewOnly: boolean;    // true = no order-level actions (Коко on a mixed order: Деивид calls and confirms it)
  /** the caller's whole-order view: each parcel with its lines and the amount the courier collects (or the goods, paid by card) */
  parts?: { who: string; mine: boolean; items: string; amount: number }[];
};

const round2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const NAME: Record<ShipGroupKey, string> = { partner: "Деивид", fulfillment: "Коко" };

function parcelOf(o: AdminOrder, g: ShipGroupKey) {
  const row = o.shipments?.find((p) => p.ship_group === g);
  const part = partOf(o as unknown as SplitOrder, g);
  const items = (row?.items?.length ? row.items : part?.items ?? []) as AdminOrder["items"];
  const goods = round2(row ? num(row.goods_amount) : part?.goods ?? 0);
  const shipping = round2(row ? num(row.shipping_amount) : part?.shipping ?? 0);
  return { row, items, goods, shipping };
}

/** The order as this staff group sees it: unchanged unless it is mixed (see above). */
export function staffViewOfOrder(group: StaffGroup, o: AdminOrder): AdminOrder {
  if (!isMixedOrder(o as unknown as SplitOrder)) return o;
  const mine = parcelGroupOf(group);
  const theirs: ShipGroupKey = mine === "partner" ? "fulfillment" : "partner";
  const shipments = o.shipments?.filter((p) => p.ship_group === mine);
  const pickups = o.pickups?.filter((p) => p.group === mine);
  if (orderInScope(group, o as unknown as SplitOrder)) {
    // the caller: the whole order, plus the two parcels spelled out
    const parts = ([mine, theirs] as ShipGroupKey[]).map((g) => {
      const p = parcelOf(o, g);
      return { who: NAME[g], mine: g === mine, items: (p.items ?? []).map((i) => `${i.name ?? i.slug ?? "продукт"} × ${Number(i.quantity ?? (i as { qty?: number }).qty ?? 1) || 1}`).join(", "), amount: round2(p.goods + p.shipping) };
    });
    return { ...o, shipments, pickups, staff_part: { other: NAME[theirs], viewOnly: false, parts } };
  }
  const p = parcelOf(o, mine);
  return {
    ...o,
    items: p.items,
    subtotal: p.goods,
    shipping_cost: p.shipping,
    total: round2(p.goods + p.shipping),
    card_discount: 0,          // already inside the parcel's goods
    promo_discount: 0,
    tracking_number: p.row?.tracking_number ?? null,
    econt_shipment_number: p.row?.econt_shipment_number ?? null,
    shipments,
    pickups,
    staff_part: { other: NAME[theirs], viewOnly: true },
  };
}
