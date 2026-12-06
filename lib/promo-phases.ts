// "Последна разпродажба на Lorenzo Ricci" (owner, 06.12.2026): ONE place for the home hero, the sale label (home sale strip, the
// red chip next to "Спестявате") and the product badge. Copy only: prices, struck prices, the 1+1 and every other offer live in
// their own files and are not touched by anything here.
//
// No dates and no countdown anywhere: the last sale runs until the owner changes these texts. Pure: no React, no server imports.

export interface PromoTexts {
  /** Small line above the hero title. */
  eyebrow: string;
  title: string;
  subtitle: string;
  ctaLabel: string;
  ctaHref: string;
  /** Sale label (home sale strip, the red chip next to "Спестявате"). */
  saleLabel: string;
  /** The badge on every product card and product page (a sold-out product keeps "Изчерпан"). */
  badge: string;
}

export const LAST_SALE: PromoTexts = {
  eyebrow: "Lorenzo Ricci · Последна разпродажба",
  title: "Последната колекция на Lorenzo Ricci",
  subtitle: "Моделите се оттеглят и няма да бъдат произвеждани отново. Остават последните бройки.",
  ctaLabel: "Виж разпродажбата",
  ctaHref: "/razprodazhba",
  saleLabel: "Последна разпродажба",
  badge: "Последни бройки",
};

/** The top bar's line (components/layout/AnnouncementBar.tsx). */
export const LAST_SALE_BAR = "Последна разпродажба на Lorenzo Ricci · Колекцията се оттегля · Доставка за 1–2 дни";

/** Product page, under the price: the count only at or below this many units (owner: "≤ 20"). */
export const RETIRE_COUNT_MAX = 20;
/** Product page, under the price (owner 06.12.2026): only "Остават само N бр." at or below RETIRE_COUNT_MAX, else nothing (null).
 *  The "Моделът се оттегля от колекцията." sentence was removed everywhere (owner). `stock` = the real available number. */
export const retireLine = (stock: number | null): string | null =>
  stock !== null && stock > 0 && stock <= RETIRE_COUNT_MAX ? `Остават само ${stock} бр.` : null;
/** Product page, under the order button. */
export const RETIRE_DELIVERY_LINE = "Доставка за 1–2 дни · Плащане при доставка с преглед и тест";

export interface ResolvedPromo {
  key: string;
  phaseId: string;
  texts: PromoTexts;
}

/** The running promo: always the last sale (kept as a function so the callers stay as they were). */
export function resolvePromo(_now?: number): ResolvedPromo {
  return { key: "lastsale", phaseId: "lastsale", texts: LAST_SALE };
}

/** Sale label of the running promo (lib/sale-campaign.ts). */
export const promoSaleLabel = (_now?: number): string => LAST_SALE.saleLabel;

/** The badge as shown now: "Последни бройки" on every product; "Изчерпан" (a sold-out product) stays. */
export function promoBadge(badge: string | undefined): string {
  return badge === "Изчерпан" ? badge : LAST_SALE.badge;
}
