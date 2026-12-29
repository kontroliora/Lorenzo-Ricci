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
  // Home hero (owner, 07.12.2026): the 1+1 on the women's jewellery up front.
  title: "Купи 1 бижу, вземи 2\u2011ро безплатно", // \u2011 = non-breaking hyphen: "2-ро" never splits
  subtitle: "Доставка за 1–2 дни. Плащате при получаване.",
  ctaLabel: "Виж бижутата",
  ctaHref: "/jewellery#damska-kolekcia",
  saleLabel: "Последна разпродажба",
  badge: "Последни бройки",
};

/** /razprodazhba page heading (kept as it was when the home hero changed, owner 07.12.2026). */
export const SALE_PAGE_TITLE = "Последната колекция на Lorenzo Ricci";

/** The top bar's line (components/layout/AnnouncementBar.tsx). */
export const LAST_SALE_BAR = "Последна разпродажба на Lorenzo Ricci · Доставка за 1–2 дни";

/** Product page, under the price: the count only at or below this many units (owner: "≤ 20"; 30.12.2026: only under 6, i.e. ≤ 5). */
export const RETIRE_COUNT_MAX = 5;
/** Product page, under the price (owner 06.12.2026): only "Остават само N бр." at or below RETIRE_COUNT_MAX, else nothing (null).
 *  The "Моделът се оттегля от колекцията." sentence was removed everywhere (owner). `stock` = the real available number. */
export const retireLine = (stock: number | null): string | null =>
  stock === null || stock <= 0 || stock > RETIRE_COUNT_MAX ? null : stock === 1 ? "Остава последният брой" : `Остават последни ${stock} бр.`; // owner 30.12.2026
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
