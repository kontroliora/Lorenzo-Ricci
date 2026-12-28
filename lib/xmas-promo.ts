// Christmas promotion (owner, 13.12.2026): the home hero and the top bar only. Copy and look, nothing else: prices, struck
// prices, the 1+1 (lib/one-plus-one.ts), the checkout and the €5 delivery are not touched by anything here.
//
// Switch: XMAS_PROMO=true in the env (Vercel) -> Christmas hero + Christmas top bar. Unset / anything else -> the last-sale hero
// and bar exactly as before (lib/promo-phases.ts). Read on the server only (app/page.tsx, components/layout/AnnouncementBar.tsx);
// the pages are built with it, so a change needs a redeploy.

export const XMAS_PROMO = process.env.XMAS_PROMO === "true";

export const XMAS_HERO = {
  eyebrow: "Lorenzo Ricci · Коледа", // not shown any more: xmasEyebrow() below (owner, 28.12.2026)
  title: "Подаръкът, който остава.",
  subtitle: "Купи една гривна, втората е подарък.",
  ctaLabel: "Избери подарък",
  ctaHref: "/jewellery#damska-kolekcia",
} as const;

/** The top bar's line while XMAS_PROMO is on (no countdown, no dates). Owner 28.12.2026: Christmas is over -
 *  "Новогодишна промоция" until the end of 07.01.2027 (Sofia), then "Зимна промоция" on its own. The pages re-render at least
 *  hourly (ISR), so the switch shows up within the hour after midnight - no redeploy needed. */
export const NEW_YEAR_BAR_UNTIL = Date.parse("2027-01-08T00:00:00+02:00");
export const xmasBar = (now: number = Date.now()): string =>
  now < NEW_YEAR_BAR_UNTIL ? "Новогодишна промоция | Купи 1, вземи 2" : "Зимна промоция | Купи 1, вземи 2";

/** The hero's small line above the title (owner, 28.12.2026): "Нова година" until the end of 07.01.2027 (Sofia), then "Зима" -
 *  the same switch moment as the top bar. The photo stays. */
export const xmasEyebrow = (now: number = Date.now()): string =>
  now < NEW_YEAR_BAR_UNTIL ? "Lorenzo Ricci · Нова година" : "Lorenzo Ricci · Зима";
