// Christmas promotion (owner, 13.12.2026): the home hero and the top bar only. Copy and look, nothing else: prices, struck
// prices, the 1+1 (lib/one-plus-one.ts), the checkout and the €5 delivery are not touched by anything here.
//
// Switch: XMAS_PROMO=true in the env (Vercel) -> Christmas hero + Christmas top bar. Unset / anything else -> the last-sale hero
// and bar exactly as before (lib/promo-phases.ts). Read on the server only (app/page.tsx, components/layout/AnnouncementBar.tsx);
// the pages are built with it, so a change needs a redeploy.

export const XMAS_PROMO = process.env.XMAS_PROMO === "true";

export const XMAS_HERO = {
  eyebrow: "Lorenzo Ricci · Коледа",
  title: "Подаръкът, който остава.",
  subtitle: "Купи една гривна, втората е подарък.",
  ctaLabel: "Избери подарък",
  ctaHref: "/jewellery#damska-kolekcia",
} as const;

/** The top bar's line while XMAS_PROMO is on (no countdown, no dates). */
export const XMAS_BAR = "Коледна промоция | Купи 1, вземи 2";
