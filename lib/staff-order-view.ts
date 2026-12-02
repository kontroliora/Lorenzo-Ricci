// Коко / Деивид on a MIXED order (owner, 02.12.2026): each one sees only HIS parcel - its lines, its goods, its delivery and its cash on
// delivery - never the other man's part. Done on the server (orders page) before the order reaches the browser, so the other part is
// not even in the page. Pure: the page and npm run test:staff use it.
import { isMixedOrder, partOf, type SplitOrder } from "./shipment-split";
import { orderInScope, parcelGroupOf, STAFF_GROUP_LABEL, type StaffGroup } from "./staff-scope";
import type { AdminOrder } from "./orders";

export type StaffPart = {
  other: string;        // whose the other parcel is ("Коко (Княжево)")
  viewOnly: boolean;    // true = he may not act on the whole order (Деивид on a mixed order: Коко calls and confirms it)
};

const round2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

/** The order as this staff group sees it: unchanged unless it is mixed; mixed -> only his parcel's lines and money. */
export function staffViewOfOrder(group: StaffGroup, o: AdminOrder): AdminOrder {
  if (!isMixedOrder(o as unknown as SplitOrder)) return o;
  const mine = parcelGroupOf(group);
  const row = o.shipments?.find((p) => p.ship_group === mine);
  const part = partOf(o as unknown as SplitOrder, mine);
  const items = (row?.items?.length ? row.items : part?.items ?? []) as AdminOrder["items"];
  const goods = round2(row ? num(row.goods_amount) : part?.goods ?? 0);
  const shipping = round2(row ? num(row.shipping_amount) : part?.shipping ?? 0);
  const other: StaffGroup = group === "womens_jewelry" ? "koko" : "womens_jewelry";
  return {
    ...o,
    items,
    subtotal: goods,
    shipping_cost: shipping,
    total: round2(goods + shipping),
    card_discount: 0,          // already inside the parcel's goods
    promo_discount: 0,
    tracking_number: row?.tracking_number ?? null,
    econt_shipment_number: row?.econt_shipment_number ?? null,
    shipments: o.shipments?.filter((p) => p.ship_group === mine),
    pickups: o.pickups?.filter((p) => p.group === mine),
    staff_part: { other: STAFF_GROUP_LABEL[other], viewOnly: !orderInScope(group, o as unknown as SplitOrder) },
  };
}
