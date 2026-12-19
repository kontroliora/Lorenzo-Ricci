import type { CartItem } from "./types";
import { isOnSale } from "./price";

// The ONE "Спестявате" total of the cart drawer and the checkout summary (owner, 14.11.2026: "must match the cart exactly"):
// every crossed-out price minus the current one + the sets / 1+1 discount + a promo code. The clutches' gift
// cardholders are not counted (they were never part of the cart's saving). The card -5% is not in it (checkout shows it apart).
export function cartSavingsEur(items: CartItem[], setsDiscount: number, promoDiscount: number): number {
  const sale = items.reduce(
    (s, { product, quantity }) => s + (isOnSale(product) ? ((product.originalPrice as number) - product.price) * quantity : 0),
    0,
  );
  return Math.round((sale + setsDiscount + promoDiscount) * 100) / 100;
}
