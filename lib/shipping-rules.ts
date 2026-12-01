// Bulgaria: the delivery price rule, ONE place for the cart, the checkout (display) and /api/order (the server recomputes it and refuses any other number).
// Since 01.12.2026 (owner): a flat EUR 5 per order with Econt - to an office, an automat or an address, cash on delivery or card, whatever and
// however many products. No free-delivery threshold any more. Pure: no React, no server imports.
// (Romania - hidden shop, not touched: lib/ro/pricing.ts roShippingCost, free from 315 lei, else 46 lei.)
export const BG_SHIPPING_EUR = 5;

/** The order line's wording (cart, checkout, Stripe line item, e-mails). */
export const BG_SHIPPING_LABEL = "Доставка с Еконт";

/** Delivery for a Bulgarian order: always BG_SHIPPING_EUR, once per order. The arguments are kept for the callers' signatures. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export const bgShippingCost = (_goodsBeforePromo?: number, _courier?: unknown): number => BG_SHIPPING_EUR;
