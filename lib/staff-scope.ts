// Коко and Деивид in the owner's panel (owner, 02.12.2026): the SAME screens as the owner (Поръчки + За пращане днес), each limited
// to his group. Pure (no server imports): the panel pages, the server actions, the middleware and the tests all use it.
//
//   admin_users.role = 'fulfillment' + admin_users.ship_group:
//     'koko'           -> Коко,   Еконт Княжево 1164: every order with a parcel of his (lib/shipment-split.ts), MIXED orders included:
//                         he calls and confirms the whole mixed order (the order is one call).
//     'womens_jewelry' -> Деивид, Еконт Ракитово 4640: the orders that are ONLY the new women's collection. A mixed order's jewellery
//                         parcel reaches him in "За пращане днес" once Коко confirmed the order; he never calls a mixed order.
//   SEEING (owner, 02.12.2026, LR-8PVNBJX5): every order with a parcel of his group, MIXED included, is on his board and in his search
//   (orderVisible), cut to HIS parcel and HIS cash on delivery (lib/staff-order-view.ts). Acting on the whole order (call result,
//   confirm, cancel, notes) stays orderInScope: a mixed order is Коко's call, Деивид sees it read-only and works only his parcel.
//   No ship_group (a fulfillment row from before 02.12.2026) = 'koko'.
// So the two lists never overlap and together they hold every order (CHRONOBG and manual orders without lines are Коко's).

import { hasFulfillmentPart, hasPartnerPart, lineGroup, type ShipGroupKey, type SplitLine, type SplitOrder } from "./shipment-split";

export type StaffGroup = "koko" | "womens_jewelry";
export const STAFF_GROUP_LABEL: Record<StaffGroup, string> = { koko: "Коко (Княжево)", womens_jewelry: "Деивид (Ракитово)" };

export const staffGroupOf = (raw: unknown): StaffGroup => (raw === "womens_jewelry" ? "womens_jewelry" : "koko");

/** May this staff group open / act on this ORDER (the Поръчки board)? */
export function orderInScope(group: StaffGroup, o: SplitOrder): boolean {
  return group === "womens_jewelry" ? hasPartnerPart(o) && !hasFulfillmentPart(o) : hasFulfillmentPart(o);
}

/** May this staff group SEE this order (board, tabs, search)? Any order with a parcel of his group, MIXED included. */
export function orderVisible(group: StaffGroup, o: SplitOrder): boolean {
  return group === "womens_jewelry" ? hasPartnerPart(o) : hasFulfillmentPart(o);
}

/** The parcel group (order_shipments.ship_group) this staff group ships. */
export const parcelGroupOf = (g: StaffGroup): ShipGroupKey => (g === "womens_jewelry" ? "partner" : "fulfillment");
/** The sender group ("За пращане днес", shipping_senders) of this staff group. */
export const senderGroupOfStaff = (g: StaffGroup): "main" | "womens_jewelry" => (g === "womens_jewelry" ? "womens_jewelry" : "main");

/** An abandoned cart belongs to the group its order would: any line of the new collection and nothing else -> Деивид, else Коко. */
export function cartInScope(group: StaffGroup, items: { slug?: string | null }[]): boolean {
  const lines = items.filter(Boolean) as SplitLine[];
  const has = new Set(lines.map(lineGroup));
  const deivid = has.has("partner") && !has.has("fulfillment");
  return group === "womens_jewelry" ? deivid : !deivid;
}

/** "Създай поръчка": the products this group may put in an order it makes (Деивид: only the new collection; Коко: everything). */
export function productAllowed(group: StaffGroup, slug: string): boolean {
  return group === "womens_jewelry" ? lineGroup({ slug }) === "partner" : true;
}

export { staffPathAllowed, STAFF_HOME } from "./staff-paths";
