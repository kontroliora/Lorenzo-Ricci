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
  /** Optional second, outlined button (home hero). */
  cta2Label?: string;
  cta2Href?: string;
  /** Sale label (home sale strip, the red chip next to "Спестявате"). */
  saleLabel: string;
  /** The badge on every product card and product page (a sold-out product keeps "Изчерпан"). */
  badge: string;
}

export const LAST_SALE: PromoTexts = {
  eyebrow: "Lorenzo Ricci · Последна разпродажба",
  // Home hero (owner, 07.12.2026): the 1+1 on the women's jewellery up front, a second button for the watches + gift.
  title: "Купи 1 бижу, вземи 2\u2011ро безплатно", // \u2011 = non-breaking hyphen: "2-ро" never splits
  subtitle: "Доставка за 1–2 дни. Плащате при получаване.",
  ctaLabel: "Виж бижутата",
  ctaHref: "/jewellery#damska-kolekcia",
  cta2Label: "Часовници + подарък",
  cta2Href: "/watches",
  saleLabel: "Последна разпродажба",
  badge: "Последни бройки",
};

/** /razprodazhba page heading (kept as it was when the home hero changed, owner 07.12.2026). */
export const SALE_PAGE_TITLE = "Последната колекция на Lorenzo Ricci";

/** The top bar's line (components/layout/AnnouncementBar.tsx). */
export const LAST_SALE_BAR = "Последна разпродажба на Lorenzo Ricci · Доставка за 1–2 дни";

/** Product page: the white "Последни бройки" badge next to the price. Hidden (owner, 13.12.2026: "скрий я, не я махай"); true = shown again.
 *  Only that one badge - the product cards' labels and "Остават само N бр." are not affected. */
export const SHOW_PRICE_LAST_PIECES_BADGE = false;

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
