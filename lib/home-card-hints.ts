// Small hints on the product cards (BG and RO, homepage and listings): what a discounted product saves and a low-stock line
// on every card. The product page has its own, looser stock threshold (PAGE_LOW_STOCK_MAX).
// Pure helpers, no React.
import { ronOf, ronOriginalOf } from "@/lib/ro/config";

/** Cards: the "Остават N бр." / "Au mai rămas N buc." line shows from this many available units downwards (and above 0). */
export const CARD_LOW_STOCK_MAX = 3;
/** Product page: the "Остават само N броя" / "Au mai rămas doar N bucăți" line shows from this many available units downwards. */
export const PAGE_LOW_STOCK_MAX = 5;

// The two hint lines look the same on every card (ProductCard, RoProductCard, the homepage carousels and leather tiles).
// Both pass WCAG AA on white, ivory and ivory-warm: green 6.4/6.1/5.8, amber-700 5.0/4.8/4.5.
export const CARD_SAVINGS_CLASS = "font-sans text-[14px] leading-snug text-[#2E6B3F]";
export const CARD_LOW_STOCK_CLASS = "font-sans text-[14px] leading-snug font-medium text-amber-700";
// Clutch cards (BG only - the Romanian shop gives no gift): the free cardholder, in navy so it never reads as the green delivery badge.
export const CARD_GIFT_CLASS = "font-sans text-[14px] leading-snug text-navy";

/** Cards: live available units when they are low enough to mention, else null (unknown, 0 = sold out and above the limit show nothing). */
export const lowStockCount = (live: number | null | undefined): number | null =>
  typeof live === "number" && live > 0 && live <= CARD_LOW_STOCK_MAX ? Math.floor(live) : null;

/** Whole euros saved while the product is on sale (struck price - current price), else null. */
export const savingsEur = (p: { price: number; originalPrice?: number }): number | null =>
  typeof p.originalPrice === "number" && p.originalPrice > p.price && Math.round(p.originalPrice - p.price) > 0
    ? Math.round(p.originalPrice - p.price)
    : null;

/** Whole lei saved while the product is on sale (the struck and the current price are both converted to lei first, like the card shows them), else null. */
export const savingsRon = (p: { price: number; originalPrice?: number; roPriceEur?: number }): number | null => {
  const old = ronOriginalOf(p);
  return old === undefined ? null : old - ronOf(p);
};

/** The cards' low-stock words (owner 30.12.2026, same as the product page): "Остават последни N бр." / "Остава последният брой". */
export const lowStockTextBg = (n: number): string => (n === 1 ? "Остава последният брой" : `Остават последни ${n} бр.`);
