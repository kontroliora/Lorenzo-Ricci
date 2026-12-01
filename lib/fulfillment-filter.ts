// Fulfillment-role order visibility (25.11.2026).
// Uses the SAME isCollectionLine predicate as the partner — one source of truth.
// Коко sees all orders EXCEPT those whose every paid line is a women's-collection piece.
// CHRONOBG orders are always visible (the partner does not handle them).

import { isCollectionLine } from "./partner/orders";
import { hasFulfillmentPart, type SplitOrder } from "./shipment-split";
import type { OrderItem } from "./orders";

type OrderLike = { items?: OrderItem[] | null; source_site?: string | null };

/** True when the fulfillment role may see this order. */
export function fulfillmentVisible(order: OrderLike): boolean {
  // the ONE rule (lib/shipment-split.ts, 01.12.2026): Коко has a parcel in it (CHRONOBG and empty / manual orders included)
  return hasFulfillmentPart(order as SplitOrder);
}

/** True when the order has at least one paid line that is NOT a women's-collection piece (Коко's goods: watches, leather, men's
 *  jewellery, cardholders ...). The same isCollectionLine; decides Коко's new-order e-mail (lib/koko/email.ts). */
export function hasMainLines(order: OrderLike): boolean {
  // the ONE rule (lib/shipment-split.ts): the order has a parcel of Коко's (a line that is not of the new women's collection)
  return (order.items ?? []).length > 0 && hasFulfillmentPart(order as SplitOrder);
}

/** True when the order contains at least one jewelry line (used for the badge). */
export function hasJewelleryLines(order: OrderLike): boolean {
  return (order.items ?? []).some(isCollectionLine);
}
