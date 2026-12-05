// Health checks for the panel's top bar + Telegram alerts. Run every 15 min by /api/cron/health (Vercel Cron). Read-only towards
// the shop: it only reads orders / checkout_events / stock, calls Stripe (list events), Econt (a status lookup) and Meta data
// already in the database, and writes health_status. Never touches prices, checkout, stock or orders.
import { RO_STORE_ENABLED } from "@/lib/ro-store";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getStripe } from "@/lib/stripe";
import { products } from "@/lib/products";
import { computeAdPerformance, fetchAdMeta, fetchOrders } from "@/lib/ad-performance";
import { periodRange, sofiaHour, sofiaDay } from "@/lib/sofia-time";
import { imageUrl } from "@/lib/image-loader";
import IMAGE_WIDTHS from "@/lib/image-widths.json";
import { findSchemaProblems } from "@/lib/schema-check";
import { DIGEST_QUEUE_PREFIX } from "@/lib/notify-digest";

const SITE = "https://www.lorenzo-ricci.com";

export type Check = { key: string; ok: boolean; title: string; detail?: string; unknown?: boolean };
/** A check that did not run this time (it runs less often than every 15 min): its last stored state is kept as it is. */
export type Skip = { skip: string };
type Out = Check | Skip;
const isSkip = (x: Out): x is Skip => "skip" in x;

async function probe(path: string, init?: RequestInit): Promise<{ status: number; ms: number; error?: string }> {
  const t = Date.now();
  try {
    const r = await fetch(`${SITE}${path}`, { cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(15_000), headers: { "user-agent": "lr-health/1 (uptime monitor)" }, ...init });
    return { status: r.status, ms: Date.now() - t };
  } catch (e) {
    return { status: 0, ms: Date.now() - t, error: e instanceof Error ? e.name : "error" };
  }
}

// ── 1. Site + checkout up ────────────────────────────────────────────────────
async function checkSite(): Promise<Check[]> {
  // A product page that is on the shelf (lib/storefront.ts: a hidden collection's page answers 301, which is not a failure but is no longer a product page to watch).
  const sample = products.find((p) => p.inStock) ?? products[0];
  const pages = ["/", ...(RO_STORE_ENABLED ? ["/ro"] : []), ...(sample ? [`/products/${sample.slug}`] : [])]; // RO only while the store is on (lib/ro-store.ts)
  // The order endpoints answer GET with 405 when they are deployed and alive; 5xx / timeout = the checkout cannot take orders.
  const checkout = ["/api/order", ...(RO_STORE_ENABLED ? ["/api/order-ro"] : [])];
  const [p, c] = await Promise.all([Promise.all(pages.map((x) => probe(x))), Promise.all(checkout.map((x) => probe(x)))]);
  const bad = (paths: string[], res: { status: number; error?: string }[]) =>
    paths.map((x, i) => ({ x, r: res[i] })).filter(({ r }) => r.status === 0 || r.status >= 500).map(({ x, r }) => `${x} → ${r.status || r.error}`);
  const badP = bad(pages, p);
  const badC = bad(checkout, c);
  return [
    { key: "site", ok: badP.length === 0, title: "Сайтът не отговаря / 5xx", detail: badP.join(", ") || undefined },
    { key: "checkout", ok: badC.length === 0, title: "Поръчките (checkout) не работят / 5xx", detail: badC.join(", ") || undefined },
  ];
}

// ── 2. Server errors / failed orders / 409 price mismatches (checkout_events) ─
async function checkCheckoutErrors(sb: SupabaseClient): Promise<Check[]> {
  const since = new Date(Date.now() - 60 * 60_000).toISOString();
  const q = await sb.from("checkout_events").select("kind, code, status").gte("created_at", since).in("kind", ["server", "network"]).limit(1000);
  if (q.error) return [{ key: "checkout_errors", ok: true, unknown: true, title: "Грешки при поръчка", detail: "checkout_events не може да се прочете" }];
  const rows = q.data ?? [];
  const s5 = rows.filter((r) => r.kind === "server" && Number(r.status) >= 500).length;
  const net = rows.filter((r) => r.kind === "network").length;
  const price = rows.filter((r) => r.kind === "server" && Number(r.status) === 409 && /price|mismatch/i.test(String(r.code ?? ""))).length;
  const other409 = rows.filter((r) => r.kind === "server" && Number(r.status) === 409).length - price;
  return [
    { key: "server_errors", ok: s5 + net < 3, title: "Скок на сървърни грешки при поръчка", detail: `${s5} × 5xx, ${net} × мрежова грешка за последния час` },
    { key: "price_409", ok: price < 3, title: "Много 409 разминаване в цената", detail: `${price} × price_mismatch за последния час` },
    { key: "failed_orders", ok: other409 < 5, title: "Много отказани поръчки (409)", detail: `${other409} × 409 (наличност / промо / продукт) за последния час` },
  ];
}

// ── 3. Stripe webhook deliveries ─────────────────────────────────────────────
async function checkStripe(): Promise<Check> {
  const base = { key: "stripe_webhook", title: "Stripe webhook не се доставя" };
  if (!(process.env.STRIPE_SECRET_KEY ?? "").trim()) return { ...base, ok: true, unknown: true, detail: "няма STRIPE_SECRET_KEY" };
  try {
    const stripe = getStripe();
    const now = Math.floor(Date.now() / 1000);
    // Events of the last 6 hours, older than 10 minutes (Stripe retries within seconds), that are still not delivered.
    const failed = await stripe.events.list({ delivery_success: false, created: { gte: now - 6 * 3600, lte: now - 600 }, limit: 20 });
    const list = failed.data.filter((e) => e.pending_webhooks > 0);
    return { ...base, ok: list.length === 0, detail: list.length ? `${list.length} недоставени: ${list.slice(0, 5).map((e) => e.type).join(", ")}` : undefined };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // A restricted key without "Events: read" cannot check this: shown as unknown, never as a problem.
    if (/permission|restricted|rak_|does not have/i.test(msg)) return { ...base, ok: true, unknown: true, detail: "ключът няма право Events: read" };
    return { ...base, ok: false, title: "Stripe API не отговаря", detail: msg.slice(0, 160) };
  }
}

// ── 4. Econt API ─────────────────────────────────────────────────────────────
// Authenticated ping: getClientProfiles is small (< 1 KB) and, unlike getShipmentStatuses (which answers 200 even with no login
// at all), refuses to answer without valid credentials, so a green check means OUR login works. Econt reports a bad login as
// HTTP 517 with { type: "ExAccessDenied" | "ExInvalidParam", message: "Невалидно потребителско име ..." }, not as 401/403.
// A timeout / network error / 5xx is retried once before the check goes red; a refused login is not retried.
const ECONT_PING = "Profile/ProfileService.getClientProfiles";
const ECONT_TIMEOUT_MS = 20_000;
export async function checkEcont(): Promise<Check> {
  const base = { key: "econt", title: "Econt API не работи" };
  const user = (process.env.ECONT_USER ?? "").trim();
  if (!user) return { ...base, ok: true, unknown: true, detail: "няма ECONT_USER" };
  if (!(process.env.ECONT_PASS ?? "").trim()) return { ...base, ok: false, title: "Econt: липсва парола", detail: "няма ECONT_PASS" };
  const auth = "Basic " + Buffer.from(`${user}:${process.env.ECONT_PASS ?? ""}`).toString("base64");
  const where = `ee.econt.com ${ECONT_PING}`;
  let last = "";
  for (let attempt = 1; attempt <= 2; attempt++) {
    const t = Date.now();
    try {
      const r = await fetch(`https://ee.econt.com/services/${ECONT_PING}.json`, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: auth },
        body: "{}", cache: "no-store", signal: AbortSignal.timeout(ECONT_TIMEOUT_MS),
      });
      const j = (await r.json().catch(() => null)) as { type?: string; message?: string; profiles?: unknown[] } | null;
      const msg = String(j?.message ?? "").slice(0, 120);
      if (r.status === 401 || r.status === 403 || /ExAccessDenied/.test(String(j?.type)) || /потребителско име|парола|password/i.test(msg))
        return { ...base, ok: false, title: "Econt: логинът ни е отказан", detail: `${where} → HTTP ${r.status}: ${msg || "грешно потребителско име / парола"}` };
      if (r.ok && j && Array.isArray(j.profiles)) return { ...base, ok: true, detail: `${where} → HTTP ${r.status}, ${Date.now() - t} ms${attempt > 1 ? " (от 2-ри опит)" : ""}` };
      last = `${where} → HTTP ${r.status}${msg ? `: ${msg}` : j ? "" : " (невалиден отговор)"}`;
      if (r.status < 500 && j) break; // a real answer that is not a login problem and not a server error: retrying will not help
    } catch (e) {
      const name = e instanceof Error ? e.name : "error";
      last = `${where} → ${name === "TimeoutError" ? `няма отговор за ${ECONT_TIMEOUT_MS / 1000} с` : `${name}: ${e instanceof Error ? e.message.slice(0, 80) : ""}`}`;
    }
  }
  return { ...base, ok: false, detail: `${last} (2 опита)` };
}

// ── 5. Ads ───────────────────────────────────────────────────────────────────
// Start of the last 6 hours that fall inside 09:00-23:00 Sofia (night hours do not count).
function sixDayHoursAgo(now = new Date()): Date {
  let t = now.getTime(), need = 6 * 60;
  while (need > 0) {
    t -= 15 * 60_000;
    const h = sofiaHour(new Date(t));
    if (h >= 9 && h < 23) need -= 15;
  }
  return new Date(t);
}


const STOP_ZERO_X = 2, STOP_CPA_X = 1.3, STOP_MIN_SPEND7 = 50, AOV_SHARE = 0.22, MIN_ORDERS_FOR_AOV = 10;
async function adStopRule(sb: SupabaseClient): Promise<Check[]> {
  const today = periodRange("today");
  const perfOf = (k: "7d" | "30d") => { const r = periodRange(k); return computeAdPerformance(sb, { since: r.sinceDay, until: r.untilDay, startISO: r.startISO, endISO: r.endISO, today: r.untilDay, todayStartISO: today.startISO, market: "all" }); };
  const [p30, p7] = await Promise.all([perfOf("30d"), perfOf("7d")]);
  const camp = new Map<string, { name: string; value: number; buys: number }>();
  for (const a of p30.ads) {
    const c = camp.get(a.campaign_id) ?? { name: a.campaign_name, value: 0, buys: 0 };
    c.value += a.metaValue; c.buys += a.metaPurchases; camp.set(a.campaign_id, c);
  }
  const targetOf = (cid: string) => {
    const c = camp.get(cid);
    if (c && c.buys >= MIN_ORDERS_FOR_AOV && c.value > 0) return Math.round((c.value / c.buys) * AOV_SHARE * 100) / 100;
    return /часовн|watch|chrono/i.test(c?.name ?? "") ? 20 : 25;
  };
  const by7 = new Map(p7.ads.map((a) => [a.ad_id, a]));
  const out: Check[] = [];
  for (const a of p30.ads) {
    if (a.status !== "ACTIVE") continue;
    const t = targetOf(a.campaign_id);
    const a7 = by7.get(a.ad_id);
    const sp7 = a7?.spend ?? 0, o7 = a7?.metaPurchases ?? 0;
    const cpa7 = o7 > 0 ? sp7 / o7 : Infinity;
    let why: string | null = null;
    if (a.metaPurchases === 0 && a.spend >= STOP_ZERO_X * t) why = `€${a.spend.toFixed(2)} за 30 дни без покупка (праг €${(STOP_ZERO_X * t).toFixed(2)} = 2× цел €${t.toFixed(2)})`;
    else if (sp7 >= STOP_MIN_SPEND7 && cpa7 > STOP_CPA_X * t) why = `7 дни: €${sp7.toFixed(2)} за ${o7} ${o7 === 1 ? "покупка" : "покупки"}${o7 ? ` = €${cpa7.toFixed(2)} на покупка` : ""} (праг €${(STOP_CPA_X * t).toFixed(2)} = 1,3× цел €${t.toFixed(2)})`;
    if (why) out.push({ key: `ad_rule:${a.ad_id}`, ok: false, title: `Спри рекламата „${a.ad_name}"`, detail: `${a.campaign_name} · ${why}` });
  }
  return out;
}

async function checkAds(sb: SupabaseClient): Promise<Check[]> {
  const out: Check[] = [];
  const metas = await fetchAdMeta(sb);
  if (!metas.length) return [{ key: "meta_sync", ok: true, unknown: true, title: "Meta данни", detail: "още няма синхронизирани реклами" }];
  const active = metas.filter((m) => m.effective_status === "ACTIVE");

  const r = periodRange("today");
  const perf = await computeAdPerformance(sb, { since: r.sinceDay, until: r.untilDay, startISO: r.startISO, endISO: r.endISO, today: r.untilDay, todayStartISO: r.startISO, market: "all" });

  // Meta data fresh? (synced hourly)
  const ageH = perf.lastSync ? (Date.now() - Date.parse(perf.lastSync)) / 3_600_000 : null;
  out.push({ key: "meta_sync", ok: ageH == null || ageH < 3, title: "Meta данните не се обновяват", detail: ageH == null ? undefined : `последно преди ${ageH.toFixed(1)} ч` });

  // The owner's stop rule (03.12.2026, same as ads-audit/analyze.py): target per campaign = 0.22 × its average order over 30 days
  // (Meta purchases; under 10 purchases: €25 jewellery / €20 watches). An ACTIVE ad is "stop" when it spent 2× target in 30 days
  // with 0 purchases, OR €50+ in 7 days at more than 1.3× target per purchase (0 purchases = infinite). One problem per ad; it is
  // sent once a day, in the 18:00 summary. (The ROAS tab's red cells keep the 3-day view.)
  for (const s of await adStopRule(sb)) out.push(s);

  // Sold-out product with an active ad.
  const soldOut = new Set(products.filter((p) => !p.inStock).map((p) => p.slug));
  const inv = await sb.from("wallet_inventory").select("slug, stock").lte("stock", 0);
  for (const row of inv.data ?? []) if (row?.slug) soldOut.add(String(row.slug));
  for (const ad of active) {
    if (ad.product_slug && soldOut.has(ad.product_slug))
      out.push({ key: `soldout:${ad.ad_id}`, ok: false, title: `Изчерпан продукт с активна реклама: ${products.find((p) => p.slug === ad.product_slug)?.name ?? ad.product_slug}`, detail: `реклама „${ad.ad_name ?? ad.ad_id}" (${ad.campaign_name ?? ""})` });
  }

  // No orders for 6 daytime hours while ads are running (09:00-23:00 Sofia).
  const h = sofiaHour();
  const spendingToday = perf.ads.some((a) => a.todaySpend > 0);
  if (h >= 9 && h < 23 && active.length > 0 && spendingToday) {
    const since = sixDayHoursAgo();
    const orders = await fetchOrders(sb, since.toISOString(), new Date().toISOString());
    out.push({ key: "no_orders_6h", ok: orders.length > 0, title: "Няма поръчки 6 часа, а рекламите вървят", detail: `от ${since.toLocaleTimeString("bg-BG", { timeZone: "Europe/Sofia", hour: "2-digit", minute: "2-digit" })} · €${perf.totals.spend.toFixed(2)} разход днес` });
  } else {
    out.push({ key: "no_orders_6h", ok: true, title: "Няма поръчки 6 часа, а рекламите вървят" });
  }
  return out;
}

// ── 6. Browser JS errors (client_errors, written by /api/client-error) ──────
// Same error 5+ times in the last hour -> problem; ANY error while the cart / checkout is open -> problem. Rows older than 14 days
// are deleted here (once an hour).
const CLIENT_ERR_REPEAT = 5;
const CLIENT_ERR_KEEP_DAYS = 14;
async function checkClientErrors(sb: SupabaseClient): Promise<Check[]> {
  if (new Date().getUTCMinutes() < 15)
    await sb.from("client_errors").delete().lt("created_at", new Date(Date.now() - CLIENT_ERR_KEEP_DAYS * 86_400_000).toISOString());
  const q = await sb.from("client_errors").select("sig, message, page, area, market, browser, weight").gte("created_at", new Date(Date.now() - 60 * 60_000).toISOString()).limit(2000);
  if (q.error) return [{ key: "client_errors", ok: true, unknown: true, title: "JS грешки в браузъра", detail: "client_errors няма (supabase/monitoring_v2.sql)" }];
  type G = { n: number; message: string; pages: Set<string>; browsers: Set<string>; checkout: boolean; markets: Set<string> };
  const by = new Map<string, G>();
  for (const r of q.data ?? []) {
    const g = by.get(r.sig) ?? { n: 0, message: r.message, pages: new Set(), browsers: new Set(), checkout: false, markets: new Set() };
    g.n += Number(r.weight) || 1; g.pages.add(r.page); if (r.browser) g.browsers.add(r.browser); g.markets.add(r.market);
    if (r.area === "cart" || r.area === "checkout") g.checkout = true;
    by.set(r.sig, g);
  }
  const out: Check[] = [{ key: "client_errors", ok: true, title: "JS грешки в браузъра", detail: `${[...by.values()].reduce((s, g) => s + g.n, 0)} за последния час` }];
  for (const [sig, g] of by) {
    const detail = `${g.n}× за час · ${[...g.markets].join("/").toUpperCase()} · ${[...g.pages].slice(0, 3).join(", ")} · ${[...g.browsers].slice(0, 3).join(", ")}`;
    if (g.checkout) out.push({ key: `cerr_co:${sig}`, ok: false, title: `JS грешка в количката / поръчката: ${g.message.slice(0, 140)}`, detail });
    else if (g.n >= CLIENT_ERR_REPEAT) out.push({ key: `cerr:${sig}`, ok: false, title: `JS грешка ${g.n}× за час: ${g.message.slice(0, 140)}`, detail });
  }
  return out;
}

// ── 7. Product images (404) ──────────────────────────────────────────────────
// HEAD of every product photo (cover, hover, gallery) and its 800 px copy. Runs after each new deployment and otherwise every
// 6 hours (~500 HEAD requests to static files, no function runs); the time + deployment of the last run are in '_img_check'.
const IMG_EVERY_MS = 6 * 3600_000;
export async function checkImages(sb: SupabaseClient): Promise<Out> {
  const deploy = process.env.VERCEL_DEPLOYMENT_ID ?? process.env.VERCEL_GIT_COMMIT_SHA ?? "local";
  const last = (await sb.from("health_status").select("detail, checked_at").eq("key", "_img_check").maybeSingle()).data;
  if (last && last.detail === deploy && Date.now() - Date.parse(last.checked_at) < IMG_EVERY_MS) return { skip: "product_images" };
  const paths = new Set<string>();
  for (const p of products) {
    const q = p as unknown as { coverImage?: { src?: string }; hoverImage?: { src?: string }; images?: { src?: string }[] };
    for (const src of [q.coverImage?.src, q.hoverImage?.src, ...(q.images ?? []).map((i) => i.src)]) {
      if (!src || !src.startsWith("/")) continue;
      paths.add(src);
      paths.add(decodeURI(imageUrl(src, IMAGE_WIDTHS.widths[1]).split("?")[0])); // one of its resized copies (lib/image-loader.ts): a photo whose copies were never made shows up
    }
  }
  const list = [...paths];
  const broken: string[] = [];
  let failed = 0;
  for (let i = 0; i < list.length; i += 20) {
    const res = await Promise.all(list.slice(i, i + 20).map((x) => probe(encodeURI(x), { method: "HEAD" })));
    res.forEach((r, j) => { if (r.status === 404) broken.push(list[i + j]); else if (r.status === 0 || r.status >= 500) failed++; });
  }
  await sb.from("health_status").upsert({ key: "_img_check", ok: true, title: "image check", detail: deploy, checked_at: new Date().toISOString() }, { onConflict: "key" });
  return {
    key: "product_images", ok: broken.length === 0, title: `Липсващи снимки на продукти (404): ${broken.length}`,
    detail: broken.length ? broken.slice(0, 6).map((x) => x.split("/").slice(-2).join("/")).join(", ") + (broken.length > 6 ? ` … +${broken.length - 6}` : "")
      : `${list.length} снимки проверени${failed ? `, ${failed} без отговор` : ""}`,
  };
}

// ── 8. Synthetic shopper (every 30 min, plain HTTP, nothing is submitted) ───
// BG and RO: home -> a product page -> "add to cart" (the stock call the product page makes before the button is enabled) ->
// "open checkout" (the Econt office list the checkout form loads + the order endpoint answers). A failed step is retried once.
const BG_ADD = /Добави в количката|Добави в кошницата|Купи/;
export async function checkSynthetic(): Promise<Out> {
  if (new Date().getUTCMinutes() % 30 >= 15) return { skip: "synthetic" };
  const get = async (path: string) => {
    for (let i = 0; i < 2; i++) {
      try {
        const r = await fetch(`${SITE}${path}`, { cache: "no-store", redirect: "follow", signal: AbortSignal.timeout(15_000), headers: { "user-agent": "lr-health/1 (synthetic check)" } });
        const body = await r.text();
        if (r.status < 500 || i === 1) return { status: r.status, body };
      } catch (e) { if (i === 1) return { status: 0, body: "", error: e instanceof Error ? e.name : "error" }; }
    }
    return { status: 0, body: "" };
  };
  const steps: string[] = [];
  const fail = (step: string, why: string) => steps.push(`${step}: ${why}`);
  const sellable = products.filter((p) => p.inStock);
  const pick = (html: string, re: RegExp) => {
    const seen = new Set([...html.matchAll(re)].map((m) => m[1]));
    return sellable.find((p) => seen.has(p.slug)) ?? sellable[0];
  };

  // BG
  const home = await get("/");
  if (home.status !== 200 || !/lorenzo/i.test(home.body)) fail("BG начало", `HTTP ${home.status || home.error}`);
  const bgProduct = pick(home.body, /href="\/products\/([a-z0-9-]+)"/g);
  if (!bgProduct) fail("BG продукт", "няма продукт в наличност");
  else {
    const page = await get(`/products/${bgProduct.slug}`);
    if (page.status !== 200) fail(`BG продукт ${bgProduct.slug}`, `HTTP ${page.status || page.error}`);
    else if (!page.body.includes(bgProduct.name) && !BG_ADD.test(page.body)) fail(`BG продукт ${bgProduct.slug}`, "страницата е празна");
    const stock = await get(`/api/stock/${bgProduct.slug}`);
    let ok = stock.status === 200;
    try { ok = ok && "stock" in JSON.parse(stock.body); } catch { ok = false; }
    if (!ok) fail("BG добави в количката (наличност)", `HTTP ${stock.status || stock.error}`);
  }
  const offices = await get("/api/econt/offices");
  let officesOk = offices.status === 200;
  try { officesOk = officesOk && (JSON.parse(offices.body).offices?.length ?? 0) > 0; } catch { officesOk = false; }
  if (!officesOk) fail("BG checkout (офиси на Еконт)", `HTTP ${offices.status || offices.error}`);
  const order = await get("/api/order");
  if (order.status === 0 || order.status >= 500) fail("BG checkout (/api/order)", `HTTP ${order.status || order.error}`);

  // RO (skipped while the Romanian store is off: lib/ro-store.ts)
  if (!RO_STORE_ENABLED) return { key: "synthetic", ok: steps.length === 0, title: "Тестов купувач: стъпка се проваля (начало → продукт → количка → поръчка)", detail: steps.join(" · ") || undefined };
  const roHome = await get("/ro");
  if (roHome.status !== 200) fail("RO начало", `HTTP ${roHome.status || roHome.error}`);
  const roProduct = pick(roHome.body, /href="\/ro\/produse\/([a-z0-9-]+)"/g);
  if (roProduct) {
    const page = await get(`/ro/produse/${roProduct.slug}`);
    if (page.status !== 200) fail(`RO produs ${roProduct.slug}`, `HTTP ${page.status || page.error}`);
  }
  const roOrder = await get("/api/order-ro");
  if (roOrder.status === 0 || roOrder.status >= 500) fail("RO checkout (/api/order-ro)", `HTTP ${roOrder.status || roOrder.error}`);

  return { key: "synthetic", ok: steps.length === 0, title: "Тестов купувач: стъпка се проваля (начало → продукт → количка → поръчка)", detail: steps.join(" · ") || undefined };
}

// ── 9. Resend: bounced / failed / spam e-mails (email_events, via /api/resend-webhook) + the API key itself ─────────────
async function checkEmail(sb: SupabaseClient): Promise<Out[]> {
  const out: Out[] = [];
  const q = await sb.from("email_events").select("type, recipient, subject, reason").gte("created_at", new Date(Date.now() - 60 * 60_000).toISOString()).limit(200);
  if (q.error) out.push({ key: "email_failures", ok: true, unknown: true, title: "Имейли: отскочили / неуспешни", detail: "email_events няма (supabase/monitoring_v2.sql)" });
  else if (!(process.env.RESEND_WEBHOOK_SECRET ?? "").trim()) out.push({ key: "email_failures", ok: true, unknown: true, title: "Имейли: отскочили / неуспешни", detail: "няма RESEND_WEBHOOK_SECRET (webhook в Resend)" });
  else {
    const rows = q.data ?? [];
    const bad = rows.filter((r) => r.type !== "email.delivery_delayed");
    const delayed = rows.length - bad.length;
    const label: Record<string, string> = { "email.bounced": "отскочил", "email.failed": "неуспешен", "email.complained": "маркиран като спам" };
    out.push({
      key: "email_failures", ok: bad.length === 0 && delayed < 5, title: `Имейли с проблем за последния час: ${bad.length}${delayed ? ` (+${delayed} забавени)` : ""}`,
      detail: bad.slice(0, 4).map((r) => `${label[r.type] ?? r.type}: ${r.recipient ?? "?"} · ${r.subject ?? ""}${r.reason ? ` (${r.reason})` : ""}`).join("; ") || undefined,
    });
  }
  // The key and the sending domain, once an hour.
  if (new Date().getUTCMinutes() >= 15) { out.push({ skip: "resend_api" }); return out; }
  const key = (process.env.RESEND_API_KEY ?? "").trim();
  const base = { key: "resend_api", title: "Resend (имейли) не работи" };
  if (!key) { out.push({ ...base, ok: true, unknown: true, detail: "няма RESEND_API_KEY" }); return out; }
  try {
    const r = await fetch("https://api.resend.com/domains", { headers: { Authorization: `Bearer ${key}` }, cache: "no-store", signal: AbortSignal.timeout(10_000) });
    const j = (await r.json().catch(() => ({}))) as { data?: { name: string; status: string }[]; name?: string; message?: string };
    if (r.status === 401 && /restricted/i.test(`${j.name} ${j.message}`)) out.push({ ...base, ok: true, unknown: true, detail: "ключът е само за изпращане: домейнът не се проверява" });
    else if (r.status === 401 || r.status === 403) out.push({ ...base, ok: false, detail: `ключът е отказан (HTTP ${r.status}): ${j.message ?? ""}`.slice(0, 160) });
    else if (r.status >= 500 || !r.ok) out.push({ ...base, ok: false, detail: `HTTP ${r.status}` });
    else {
      const notOk = (j.data ?? []).filter((d) => d.status !== "verified");
      out.push({ ...base, ok: notOk.length === 0, title: notOk.length ? "Домейнът за имейли в Resend не е потвърден" : base.title, detail: notOk.map((d) => `${d.name}: ${d.status}`).join(", ") || undefined });
    }
  } catch (e) { out.push({ ...base, ok: false, detail: e instanceof Error ? `${e.name}: няма отговор` : "грешка" }); }
  return out;
}

// ── Database schema: every column / table the code expects (lib/schema-check.ts) ─
async function checkSchema(sb: SupabaseClient): Promise<Check> {
  const probs = await findSchemaProblems(sb);
  return {
    key: "db_schema", ok: probs.length === 0, title: "В базата липсва колона/таблица, която кодът очаква (пусни SQL миграцията)",
    detail: probs.map((p) => p.missing === "table" ? `таблица ${p.table}` : `${p.table}: ${p.missing.join(", ") || p.error}`).join("; ").slice(0, 300) || undefined,
  };
}

const safe = async (name: string, fn: () => Promise<Out | Out[]>): Promise<Out[]> => {
  try { const r = await fn(); return Array.isArray(r) ? r : [r]; }
  catch (e) { return [{ key: `check:${name}`, ok: true, unknown: true, title: name, detail: e instanceof Error ? e.message.slice(0, 160) : "грешка" }]; }
};

// ── Отказана остава отказана (owner, 04.12.2026) ─────────────────────────────
// Any order that left "Отказана" in the last 48 h (order_status_log: cancelled -> another status), except a late CARD payment that
// re-took an expired checkout (lib/payment-orders.ts: paid_at at that moment). Shown on the panel's bar + the 09:00 / 18:00 summary.
const ORDER_STATUSES = new Set(["new", "confirmed", "shipped", "completed", "returning", "returned", "restocked", "pending_payment"]);
export async function checkCancelledStay(sb: SupabaseClient): Promise<Check> {
  const title = "Отказана поръчка излезе от „Отказани“";
  const since = new Date(Date.now() - 48 * 3_600_000).toISOString();
  const q = await sb.from("order_status_log").select("order_id, new_status, changed_at, changed_by_email").eq("old_status", "cancelled").gte("changed_at", since).limit(500);
  if (q.error) return { key: "cancelled_stay", ok: true, unknown: true, title, detail: "order_status_log не може да се прочете" };
  const rows = ((q.data ?? []) as { order_id: number; new_status: string; changed_at: string; changed_by_email: string | null }[]).filter((r) => ORDER_STATUSES.has(r.new_status));
  if (!rows.length) return { key: "cancelled_stay", ok: true, title, detail: "няма за последните 48 ч" };
  const o = await sb.from("orders").select("id, order_ref, payment_method, paid_at").in("id", [...new Set(rows.map((r) => r.order_id))]);
  const by = new Map(((o.data ?? []) as { id: number; order_ref: string | null; payment_method: string | null; paid_at: string | null }[]).map((x) => [x.id, x]));
  const bad = rows.filter((r) => {
    const x = by.get(r.order_id);
    const latePay = x?.payment_method === "card" && !!x.paid_at && Math.abs(Date.parse(x.paid_at) - Date.parse(r.changed_at)) < 5 * 60_000;
    return !latePay;
  });
  return {
    key: "cancelled_stay", ok: bad.length === 0, title,
    detail: bad.length ? bad.map((r) => `${by.get(r.order_id)?.order_ref ?? `#${r.order_id}`} → ${r.new_status} (${r.changed_by_email ?? "автоматично"})`).join(", ").slice(0, 600) : "само късни плащания с карта",
  };
}

export async function runChecks(sb: SupabaseClient): Promise<{ checks: Check[]; keep: Set<string> }> {
  const groups = await Promise.all([
    safe("site", checkSite), safe("checkout_errors", () => checkCheckoutErrors(sb)), safe("stripe", checkStripe), safe("econt", checkEcont), safe("ads", () => checkAds(sb)),
    safe("client_errors", () => checkClientErrors(sb)), safe("images", () => checkImages(sb)), safe("synthetic", checkSynthetic), safe("email", () => checkEmail(sb)), safe("schema", () => checkSchema(sb)),
    safe("cancelled_stay", () => checkCancelledStay(sb)),
  ]);
  const all = groups.flat();
  return { checks: all.filter((x): x is Check => !isSkip(x)), keep: new Set(all.filter(isSkip).map((x) => x.skip)) };
}

// ── Telegram ─────────────────────────────────────────────────────────────────
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

import { sendTelegram } from "@/lib/telegram";
export { sendTelegram };

type Row = { key: string; ok: boolean; title: string; detail: string | null; since: string | null; checked_at: string; last_alerted_at: string | null };

// Owner's notification plan (03.12.2026). AT ONCE (Telegram): the shop, checkout, payments, Econt, e-mail sending and the database
// cannot work - once when it starts, again only if still broken 24 h later (no hourly repeats). Everything else (ads, sold-out
// product with an ad, no orders for 6 h, JS errors, bounced e-mails, Meta data, images, label errors, repeat orders) goes into ONE
// summary at 09:00 and 18:00 Sofia; the ads only at 18:00 (once a day per ad). No "Решено" messages: a fixed problem just stops.
const NOW_KEYS = new Set(["site", "checkout", "price_409", "failed_orders", "server_errors", "stripe_webhook", "econt", "synthetic", "resend_api", "db_schema"]);
export const isImmediate = (key: string) => NOW_KEYS.has(key) || key.startsWith("cerr_co:");
/** Shown in the panel only, never in the Telegram summary: bounced / failed customer e-mails (owner, 05.12.2026). */
export const NOT_TELEGRAM = new Set(["email_failures"]);
export const REPEAT_NOW_MS = 24 * 60 * 60_000;
const DIGEST_HOURS = [9, 18];
const DIGEST_MARK = "_health_digest";

/** Run the checks, store them; Telegram: the urgent ones at once, the rest in the 09:00 / 18:00 summary. */
export async function runHealth(sb: SupabaseClient, opts: { extra?: Check[]; source?: string } = {}) {
  const ran = await runChecks(sb);
  const checks = [...ran.checks, ...(opts.extra ?? [])];
  const nowISO = new Date().toISOString();
  const prev = await sb.from("health_status").select("key, ok, title, detail, since, checked_at, last_alerted_at");
  if (prev.error) throw new Error(`health_status: ${prev.error.message}`);
  const before = new Map(((prev.data ?? []) as Row[]).map((r) => [r.key, r]));

  const rows: Row[] = [];
  const due: Check[] = [];
  const seen = new Set<string>();
  for (const c of checks) {
    seen.add(c.key);
    const b = before.get(c.key);
    const wasBad = b && !b.ok;
    const alertDue = !c.ok && !c.unknown && isImmediate(c.key) && (!b?.last_alerted_at || Date.now() - Date.parse(b.last_alerted_at) >= REPEAT_NOW_MS - 60_000);
    if (alertDue) due.push(c);
    rows.push({
      key: c.key, ok: c.ok, title: c.title, detail: c.unknown ? `не е проверено: ${c.detail ?? ""}` : c.detail ?? null,
      since: c.ok ? null : (wasBad ? b!.since : nowISO), checked_at: nowISO,
      last_alerted_at: alertDue ? nowISO : c.ok ? null : b?.last_alerted_at ?? null,
    });
  }
  // Per-ad problems that did not come back this run are over.
  for (const b of before.values()) {
    // Skipped this run (runs less often) or an internal marker ('_run', '_img_check', '_meta_backfill'): left exactly as stored.
    if (seen.has(b.key) || ran.keep.has(b.key) || b.key.startsWith("_")) continue;
    rows.push({ ...b, ok: true, since: null, checked_at: nowISO, last_alerted_at: null });
  }
  // Run history: this run in '_run', the one before in '_run_prev' (detail = short JSON summary), so "the last 2 runs" can be shown.
  const prevRun = before.get("_run");
  if (prevRun) rows.push({ ...prevRun, key: "_run_prev", title: "previous run" });
  const summary = JSON.stringify({ src: opts.source ?? "cron", checks: checks.length, problems: checks.filter((c) => !c.ok).map((c) => c.key) }).slice(0, 900);
  rows.push({ key: "_run", ok: true, title: "last run", detail: summary, since: null, checked_at: nowISO, last_alerted_at: null });

  let telegram: { ok: boolean; error?: string } | null = null;
  if (due.length) {
    const lines: string[] = [`🔴 <b>Lorenzo Ricci: ${due.length} ${due.length === 1 ? "спешен проблем" : "спешни проблема"}</b>`];
    for (const c of due) lines.push(`• ${esc(c.title)}${c.detail ? `\n   <i>${esc(c.detail)}</i>` : ""}`);
    lines.push(`\n${SITE}/lr-panel-v8m3q/orders`);
    telegram = await sendTelegram(lines.join("\n"));
    if (!telegram.ok) for (const r of rows) if (due.some((d) => d.key === r.key)) r.last_alerted_at = before.get(r.key)?.last_alerted_at ?? null; // retry next run
  }

  // The 09:00 / 18:00 summary, once per slot (marker row: "<day> <hour>"), on the first run inside that hour.
  let digest: { sent: number; ok: boolean } | null = null;
  const hour = sofiaHour();
  const slot = `${sofiaDay()} ${hour}`;
  if (DIGEST_HOURS.includes(hour) && before.get(DIGEST_MARK)?.detail !== slot) {
    const queued = [...before.values()].filter((r) => r.key.startsWith(DIGEST_QUEUE_PREFIX));
    const open = checks.filter((c) => !c.ok && !c.unknown && !isImmediate(c.key) && !NOT_TELEGRAM.has(c.key) && (hour === 18 || !c.key.startsWith("ad_rule:")));
    const lines: string[] = [];
    for (const c of open) lines.push(`• ${esc(c.title)}${c.detail ? `\n   <i>${esc(c.detail)}</i>` : ""}`);
    for (const q of queued as { key: string; detail: string | null }[]) if (q.detail) lines.push(`• ${q.detail}`);
    let ok = true;
    if (lines.length) {
      const head = `📋 <b>Lorenzo Ricci: обобщение ${hour === 9 ? "09:00" : "18:00"}</b> (${lines.length})`;
      const parts: string[] = []; let cur = head;
      for (const l of lines) { if ((cur + "\n" + l).length > 3800) { parts.push(cur); cur = "(продължение)"; } cur += "\n" + l; }
      parts.push(`${cur}\n\n${SITE}/lr-panel-v8m3q/orders`);
      for (const m of parts.slice(0, 4)) { const r = await sendTelegram(m); ok = ok && r.ok; }
    }
    if (ok) {
      rows.push({ key: DIGEST_MARK, ok: true, title: "last summary", detail: slot, since: null, checked_at: nowISO, last_alerted_at: null });
      const done = (queued as { key: string }[]).map((q) => q.key);
      if (done.length) await sb.from("health_status").delete().in("key", done);
    }
    digest = { sent: lines.length, ok };
  }

  const up = await sb.from("health_status").upsert(rows, { onConflict: "key" });
  if (up.error) throw new Error(`health_status upsert: ${up.error.message}`);
  // Cleared per-ad rows are dropped so the table stays small.
  await sb.from("health_status").delete().eq("ok", true).or("key.like.ad_zero:*,key.like.ad_rule:*,key.like.cerr:*,key.like.cerr_co:*,key.like.soldout:*,key.like.check:*,key.like.test:*");

  return { checks: checks.length, problems: checks.filter((c) => !c.ok).map((c) => c.key), alerted: due.map((c) => c.key), digest, telegram, day: sofiaDay() };
}
