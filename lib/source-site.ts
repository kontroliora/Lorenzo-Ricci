// Which storefront an order came from (orders.source_site). CHRONOBG (chronobg.com) orders live in the same table but must have
// NOTHING of Lorenzo Ricci in front of their customer (owner, 02.12.2026): no Lorenzo Ricci e-mail, tracking page, logo or reference,
// and never counted in Lorenzo Ricci's turnover / ROAS / finances. Pure: safe in tests and in the browser.

export const MAIN_SITE = "lorenzo-ricci";

/** The order is Lorenzo Ricci's own (null = an order from before the column existed, also ours). */
export const isMainSite = (o: { source_site?: string | null } | null | undefined): boolean => (o?.source_site ?? MAIN_SITE) === MAIN_SITE;

/** PostgREST `.or(...)` filter: only Lorenzo Ricci's orders (the same rule as isMainSite). */
export const MAIN_SITE_FILTER = `source_site.is.null,source_site.eq.${MAIN_SITE}`;
