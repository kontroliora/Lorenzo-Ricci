// The panel pages a fulfillment user (Коко, Деивид) may open (owner, 02.12.2026): Поръчки + За пращане днес. The middleware redirects
// every other panel page to Поръчки and answers 403 on /api/admin. Its own tiny file: the middleware (edge) imports it, nothing heavy.
// + the merged label PDF of "Принтирай" (a route under Поръчки; it checks the session's group itself) and the older-orders search
// of the board (orders/older-search, the same scope rules).
// + Лист за преброяване (owner 12.12.2026): the page itself lets in only Деивид (women's jewellery) of the two.
const STAFF_PAGES = ["/lr-panel-v8m3q/orders", "/lr-panel-v8m3q/za-prashtane", "/lr-panel-v8m3q/orders/labels-pdf", "/lr-panel-v8m3q/orders/older-search", "/lr-panel-v8m3q/prebroyavane"];
export function staffPathAllowed(pathname: string): boolean {
  return STAFF_PAGES.includes(pathname.replace(/\/+$/, ""));
}
export const STAFF_HOME = "/lr-panel-v8m3q/orders";
