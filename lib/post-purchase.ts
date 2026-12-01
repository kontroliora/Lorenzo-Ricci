// Post-purchase offer on the "Поръчката е получена" screen (owner, 01.12.2026). ONE place for the rule; pure (client + server).
//
//   - cash on delivery only (a card order is already paid: no offer for now);
//   - 3 women's collection pieces, each "Добави към поръчката си – €X" at POST_PURCHASE_DISCOUNT off its current price;
//   - a tap adds the piece to the SAME order as a new line (gifts, 1+1, delivery untouched): no new delivery, no form again.
//     The cash-on-delivery amount (orders.total) grows by the line's price; the Econt label, made later, collects the new total;
//   - only while the order is still "new" (not confirmed by the team) and has no Econt waybill / tracking number, and only from the
//     browser that placed it (signed token from /api/order, POST_PURCHASE_TOKEN_MINUTES long);
//   - every addition: a row in order_addons (supabase/order_addons.sql) + one in order_status_log, and its own Meta Purchase
//     (pixel + CAPI) for the added amount only, event id = "<order ref>-addon-<n>", so it never deduplicates with the order's own.
//
// TO SWITCH IT OFF: POST_PURCHASE_ENABLED = false (the screen shows nothing, /api/order-addon refuses).

export const POST_PURCHASE_ENABLED = true;

/** −20% on the piece's current price (owner, 01.12.2026). */
export const POST_PURCHASE_DISCOUNT = 0.2;

/** How long after the order the thank-you screen may still add to it. */
export const POST_PURCHASE_TOKEN_MINUTES = 60;

/** How many pieces the block shows. */
export const POST_PURCHASE_COUNT = 3;

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The add-on price of a piece: its current price minus the discount, to the cent. */
export const addonPrice = (price: number): number => round2(price * (1 - POST_PURCHASE_DISCOUNT));

/** The Meta event id of the n-th addition to an order (1-based). Never equal to the order ref (the order's own Purchase). */
export const addonEventId = (orderRef: string, n: number): string => `${orderRef}-addon-${n}`;

export type AddonOrderState = {
  status: string | null;
  call_state?: string | null;
  payment_method?: string | null;
  tracking_number?: string | null;
  econt_shipment_number?: string | null;
  econt_label_status?: string | null;
  ship_country?: string | null;
  excluded_from_stock?: boolean | null;
};

/** Why nothing may be added to this order any more (a Bulgarian line for the customer), or null when it may. */
export function addonBlockReason(o: AddonOrderState): string | null {
  const CONFIRMED = "Поръчката вече е потвърдена и се подготвя за изпращане, затова не можем да добавим нищо към нея.";
  if (o.ship_country === "RO") return "Добавянето не е налично за тази поръчка.";
  if (o.payment_method && o.payment_method !== "cod") return "Добавянето е налично само за поръчки с наложен платеж.";
  if (o.status !== "new" || (o.call_state && o.call_state === "confirmed")) return CONFIRMED;
  if (String(o.tracking_number ?? "").trim() || String(o.econt_shipment_number ?? "").trim()) return CONFIRMED;
  if (o.econt_label_status === "pending" || o.econt_label_status === "created") return CONFIRMED;
  return null;
}
