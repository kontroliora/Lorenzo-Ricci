// Server-side finance summary (owner only): revenue, cost of goods, ad spend, Econt, returns, Stripe fees, VAT, corporate tax,
// dividend tax. Called from revenue page.tsx and revenue actions.ts.
//
// Works BEFORE supabase/finance_settings.sql has run: no finance_settings table -> the defaults below are used and the panel
// says so (settings cannot be saved yet); no wallet_inventory.unit_cost column -> every product takes its category default.
// Nothing here ever throws into the page: a failed read gives a smaller, clearly labelled summary, never a broken tab.
//
// Profit before tax (each line shown separately on the Оборот tab):
//   revenue        completed orders, fake ones excluded: goods + the delivery the customer paid (BG €5 since 01.12.2026)
//   − VAT          when registered (from the registration date on)
//   − goods        cost of goods: wallet_inventory.unit_cost, else the category default from the settings
//   − Meta ads     the same spend the ОБОРОТ · ТРАФИК · ROAS tab uses (Meta API days + the manual entries on the ROAS tab)
//   − Econt        € per parcel × parcels of the completed orders + the cash-on-delivery fee % of the collected amount
//                  (Econt's price is not stored per parcel anywhere, so both are settings)
//   − returns      returned / refused parcels: € per parcel for the delivery out AND back (default €10, like the ROAS tab)
//   − Stripe       the real fee of each completed card order from the Stripe API (read only); if Stripe cannot be read,
//                  the % + fixed fee from the settings; neither -> shown as unknown, never guessed

import { adminDb, getAdminSession } from "@/lib/supabase/admin-db";
import { allProducts } from "@/lib/products";
import { EUR_RON } from "@/lib/ro/config";
import { sofiaDay, sofiaMidnight } from "@/lib/sofia-time";
import { RETURN_STATUSES } from "@/lib/order-status";
import { getStripe } from "@/lib/stripe";
import type { ProductCategory } from "@/lib/types";
import type { SpendPeriods } from "@/lib/roas";
import { MAIN_SITE_FILTER } from "./source-site";

// ── Types ────────────────────────────────────────────────────────────────────

export type FinanceSettings = {
  vat_registered: boolean;
  vat_registration_date: string | null;  // "YYYY-MM-DD" or null
  vat_rate: number;
  corporate_tax_rate: number;
  dividend_tax_rate: number;
  default_cost_watches: number | null;
  default_cost_jewellery: number | null;
  default_cost_wallets: number | null;
  default_cost_cardholders: number | null;
  default_cost_bags: number | null;
  econt_cost_per_parcel: number | null;    // € Econt charges the shop for one delivered parcel
  econt_cod_fee_percent: number | null;    // % Econt takes of a cash-on-delivery amount
  return_cost_per_parcel: number | null;   // € for a returned / refused parcel: delivery out + back
  stripe_fee_percent: number | null;       // fallback only (when the Stripe API cannot be read)
  stripe_fee_fixed: number | null;         // € per card payment, fallback only
};

export type PeriodTax = {
  goods_revenue: number;
  delivery_revenue: number;
  gross_revenue: number;
  vat: number;
  net_revenue: number;
  cogs: number;
  ad_spend: number;
  parcels: number;
  econt_delivery: number | null;   // null = no "€ per parcel" in the settings
  cod_collected: number;
  econt_cod_fee: number | null;    // null = no COD fee % in the settings
  returns_count: number;
  returns_cost: number | null;
  card_orders: number;
  stripe_fees: number | null;      // null = unknown (no API, no fallback setting)
  stripe_fee_orders_missing: number;
  profit_before_tax: number;
  corporate_tax: number;
  profit_after_tax: number;
  dividend_tax: number;
  net_to_owner: number;
  missing_costs_count: number;
};

export type FinanceSummary = {
  settings: FinanceSettings;
  current_month: PeriodTax;
  last_month: PeriodTax;
  all_time: PeriodTax;
  ytd_taxable_revenue: number;
  missing_cost_names: string[];
  schema: { settings_table: boolean; unit_cost_column: boolean };
  stripe_source: "api" | "settings" | "none";
};

// ── Defaults ─────────────────────────────────────────────────────────────────

export const DEFAULT_SETTINGS: FinanceSettings = {
  vat_registered: true,
  vat_registration_date: null,
  vat_rate: 20,
  corporate_tax_rate: 10,
  dividend_tax_rate: 5,
  default_cost_watches: 10,
  default_cost_jewellery: 3,
  default_cost_wallets: null,
  default_cost_cardholders: 6,
  default_cost_bags: null,
  econt_cost_per_parcel: null,
  econt_cod_fee_percent: null,
  return_cost_per_parcel: 10,   // = UNCOLLECTED_DELIVERY_COST of the ROAS tab
  stripe_fee_percent: null,
  stripe_fee_fixed: null,
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const numOrNull = (v: unknown): number | null => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

// ── Settings CRUD ────────────────────────────────────────────────────────────

/** The settings + whether the finance_settings table exists at all (before the SQL it does not: defaults, read only). */
export async function readFinanceSettings(): Promise<{ settings: FinanceSettings; tableExists: boolean }> {
  try {
    const sb = await adminDb();
    const { data, error } = await sb.from("finance_settings").select("*").maybeSingle();
    if (error) return { settings: { ...DEFAULT_SETTINGS }, tableExists: false };
    if (!data) return { settings: { ...DEFAULT_SETTINGS }, tableExists: true };
    const d = data as Record<string, unknown>;
    const pick = (k: keyof FinanceSettings) => (k in d ? numOrNull(d[k]) : (DEFAULT_SETTINGS[k] as number | null));
    return {
      tableExists: true,
      settings: {
        vat_registered:           d.vat_registered != null ? Boolean(d.vat_registered) : true,
        vat_registration_date:    typeof d.vat_registration_date === "string" ? d.vat_registration_date : null,
        vat_rate:                 Number(d.vat_rate) || 20,
        corporate_tax_rate:       Number(d.corporate_tax_rate) || 10,
        dividend_tax_rate:        Number(d.dividend_tax_rate) || 5,
        default_cost_watches:     pick("default_cost_watches"),
        default_cost_jewellery:   pick("default_cost_jewellery"),
        default_cost_wallets:     pick("default_cost_wallets"),
        default_cost_cardholders: pick("default_cost_cardholders"),
        default_cost_bags:        pick("default_cost_bags"),
        econt_cost_per_parcel:    pick("econt_cost_per_parcel"),
        econt_cod_fee_percent:    pick("econt_cod_fee_percent"),
        return_cost_per_parcel:   pick("return_cost_per_parcel"),
        stripe_fee_percent:       pick("stripe_fee_percent"),
        stripe_fee_fixed:         pick("stripe_fee_fixed"),
      },
    };
  } catch {
    return { settings: { ...DEFAULT_SETTINGS }, tableExists: false };
  }
}

export async function getFinanceSettings(): Promise<FinanceSettings> {
  return (await readFinanceSettings()).settings;
}

export async function saveFinanceSettings(input: Partial<FinanceSettings>): Promise<{ ok: boolean; error?: string }> {
  if ((await getAdminSession())?.role !== "owner") return { ok: false, error: "Нямате достъп" };
  try {
    const sb = await adminDb();
    const payload: Record<string, unknown> = { id: true, updated_at: new Date().toISOString() };
    for (const [k, v] of Object.entries(input)) {
      if (v === undefined) continue;
      payload[k] = v === "" ? null : v;
    }
    const { error } = await sb.from("finance_settings").upsert(payload as never, { onConflict: "id" });
    if (error) {
      if (error.code === "PGRST205" || error.code === "42P01" || /finance_settings/.test(error.message))
        return { ok: false, error: "Таблицата finance_settings още не е създадена (пусни supabase/finance_settings.sql)." };
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

// ── Finance Summary ──────────────────────────────────────────────────────────

type OrderRow = {
  id: number;
  items: { slug?: unknown; name?: unknown; quantity?: unknown; qty?: unknown; gift?: unknown; price?: unknown }[] | null;
  total: number | null;
  shipping_cost: number | null;
  ship_country: string | null;
  status: string;
  completed_at: string | null;
  returning_at?: string | null;
  created_at: string;
  excluded_from_stock: boolean | null;
  payment_method?: string | null;
  payment_status?: string | null;
  stripe_payment_intent?: string | null;
};

function sofiaMonthStr(isoDate: string): string {
  const p = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Sofia", year: "numeric", month: "2-digit",
  }).formatToParts(new Date(isoDate));
  const y = p.find((x) => x.type === "year")?.value ?? "0000";
  const m = p.find((x) => x.type === "month")?.value ?? "00";
  return `${y}-${m}`;
}

/** Orders for the summary, richest select first: a database without the payment / return columns still reads. */
async function readOrders(): Promise<OrderRow[]> {
  const sb = await adminDb();
  const base = "id, items, total, shipping_cost, ship_country, status, completed_at, created_at, excluded_from_stock";
  const tiers = [`${base}, returning_at, payment_method, payment_status, stripe_payment_intent`, `${base}, returning_at`, base];
  const statuses = ["completed", ...RETURN_STATUSES];
  for (const cols of tiers) {
    const { data, error } = await sb.from("orders").select(cols).in("status", statuses).or(MAIN_SITE_FILTER);   // Lorenzo Ricci only (never CHRONOBG)
    if (!error) return (data ?? []) as unknown as OrderRow[];
  }
  return [];
}

/** Parcels per order (order_shipments, 01.12.2026: a mixed order = 2). An order without rows = 1 parcel. */
async function readParcels(): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  try {
    const sb = await adminDb();
    const { data, error } = await sb.from("order_shipments").select("order_id");
    if (error) return out;
    for (const r of (data ?? []) as { order_id: number }[]) out.set(r.order_id, (out.get(r.order_id) ?? 0) + 1);
  } catch { /* table missing: 1 parcel per order */ }
  return out;
}

/** Real Stripe fee per PaymentIntent (EUR), read only. null = Stripe could not be read (no key, network, permissions). */
export async function readStripeFees(sinceISO: string | null): Promise<Map<string, number> | null> {
  if (!(process.env.STRIPE_SECRET_KEY ?? "").trim()) return null;
  try {
    const stripe = getStripe();
    const fees = new Map<string, number>();
    const created = sinceISO ? { gte: Math.floor(new Date(sinceISO).getTime() / 1000) - 86_400 } : undefined;
    let startingAfter: string | undefined;
    for (let page = 0; page < 20; page++) {
      const res = await stripe.balanceTransactions.list({ type: "charge", limit: 100, created, starting_after: startingAfter, expand: ["data.source"] });
      for (const bt of res.data) {
        const src = bt.source as { payment_intent?: string | { id: string } | null } | null;
        const pi = typeof src?.payment_intent === "string" ? src.payment_intent : src?.payment_intent?.id;
        if (!pi) continue;
        fees.set(pi, (fees.get(pi) ?? 0) + bt.fee / 100);   // bt.fee is in the balance currency (EUR), minor units
      }
      if (!res.has_more || !res.data.length) break;
      startingAfter = res.data[res.data.length - 1].id;
    }
    return fees;
  } catch (e) {
    console.error("[finance] Stripe fees unavailable:", e instanceof Error ? e.message : e);
    return null;
  }
}

/** Cost per unit for a product slug: wallet_inventory.unit_cost, else the category default from the settings, else null (unknown).
 *  Used by the real-money profit of the Оборот period block (lib/revenue-period.ts). */
export async function getUnitCostResolver(settings: FinanceSettings): Promise<(slug: string) => number | null> {
  const sb = await adminDb();
  const res = await sb.from("wallet_inventory").select("slug, unit_cost");
  const rows = (res.error ? [] : res.data ?? []) as { slug: string; unit_cost: number | null }[];
  const db = new Map<string, number>(rows.filter((r) => r.unit_cost != null).map((r) => [r.slug, Number(r.unit_cost)]));
  const cat = new Map<string, ProductCategory>(allProducts.map((p) => [p.slug, p.category]));
  const def: Record<ProductCategory, number | null> = {
    watches: settings.default_cost_watches, jewellery: settings.default_cost_jewellery, wallets: settings.default_cost_wallets,
    cardholders: settings.default_cost_cardholders, bags: settings.default_cost_bags,
  } as Record<ProductCategory, number | null>;
  return (slug: string) => (db.has(slug) ? db.get(slug)! : cat.has(slug) ? def[cat.get(slug)!] ?? null : null);
}

/** Server-only. Returns null if not owner. Never throws for a missing table / column (see the header). */
export async function getFinanceSummary(spend?: SpendPeriods | null): Promise<FinanceSummary | null> {
  if ((await getAdminSession())?.role !== "owner") return null;

  const sb = await adminDb();
  const [{ settings, tableExists }, orders, parcelsOf, costsRes] = await Promise.all([
    readFinanceSettings(),
    readOrders(),
    readParcels(),
    sb.from("wallet_inventory").select("slug, unit_cost"),
  ]);
  const unitCostColumn = !costsRes.error;
  const costs = (unitCostColumn ? costsRes.data ?? [] : []) as { slug: string; unit_cost: number | null }[];

  const live = orders.filter((o) => !o.excluded_from_stock);
  const cardCompleted = live.filter((o) => o.status === "completed" && o.payment_method === "card" && o.stripe_payment_intent);
  const firstCard = cardCompleted.map((o) => o.created_at).sort()[0] ?? null;
  const stripeFees = cardCompleted.length ? await readStripeFees(firstCard) : new Map<string, number>();
  const fallbackStripe = settings.stripe_fee_percent != null || settings.stripe_fee_fixed != null;
  const stripeSource: FinanceSummary["stripe_source"] = stripeFees ? "api" : fallbackStripe ? "settings" : "none";

  const dbCostMap = new Map<string, number>(costs.filter((r) => r.unit_cost != null).map((r) => [r.slug, Number(r.unit_cost)]));
  const slugCatMap = new Map<string, ProductCategory>(allProducts.map((p) => [p.slug, p.category]));
  const catDefault = (cat: ProductCategory): number | null => {
    if (cat === "watches")     return settings.default_cost_watches;
    if (cat === "jewellery")   return settings.default_cost_jewellery;
    if (cat === "wallets")     return settings.default_cost_wallets;
    if (cat === "cardholders") return settings.default_cost_cardholders;
    if (cat === "bags")        return settings.default_cost_bags;
    return null;
  };
  const resolveUnitCost = (slug: string): number | null => {
    if (dbCostMap.has(slug)) return dbCostMap.get(slug)!;
    const cat = slugCatMap.get(slug);
    return cat ? catDefault(cat) : null;
  };

  const today = sofiaDay();
  const curMonthKey = today.slice(0, 7);
  const [y, m] = curMonthKey.split("-").map(Number);
  const prevMonthKey = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
  const ytdStartISO = sofiaMidnight(`${today.slice(0, 4)}-01-01`).toISOString();
  const vatDate = settings.vat_registration_date;

  type Acc = { goods: number; delivery: number; vatGross: number; cogs: number; missing: number; parcels: number; cod: number;
    returns: number; cards: number; stripe: number; stripeMissing: number };
  const zero = (): Acc => ({ goods: 0, delivery: 0, vatGross: 0, cogs: 0, missing: 0, parcels: 0, cod: 0, returns: 0, cards: 0, stripe: 0, stripeMissing: 0 });
  const acc = { cur: zero(), prev: zero(), all: zero() };
  const bucketsOf = (iso: string) => {
    const mon = sofiaMonthStr(iso);
    return [acc.all, ...(mon === curMonthKey ? [acc.cur] : []), ...(mon === prevMonthKey ? [acc.prev] : [])];
  };
  let ytdRevenue = 0;
  const missingNames = new Set<string>();

  for (const order of live) {
    const ro = order.ship_country === "RO";
    const parcels = Math.max(1, parcelsOf.get(order.id) ?? 1);

    // Returned / refused parcel: no revenue, only the delivery out + back (by the date it started coming back)
    if (order.status !== "completed") {
      for (const a of bucketsOf(order.returning_at ?? order.created_at)) a.returns += parcels;
      continue;
    }

    const dateISO = order.completed_at ?? order.created_at;
    const total = Number(order.total) || 0;
    const ship = Number(order.shipping_cost) || 0;
    const toEur = (n: number) => (ro ? n / EUR_RON : n);
    const goods = toEur(total - ship);
    const delivery = toEur(ship);
    const vatApply = settings.vat_registered && (!vatDate || dateISO.slice(0, 10) >= vatDate);

    let cogs = 0;
    let missingCount = 0;
    for (const item of Array.isArray(order.items) ? order.items : []) {
      const slug = typeof item.slug === "string" ? item.slug : "";
      if (!slug) continue;
      const qty = Math.max(1, Math.floor(Number(item.quantity ?? item.qty ?? 1)) || 1);
      const cost = resolveUnitCost(slug);
      if (cost != null) cogs += qty * cost;
      else { missingCount++; missingNames.add(typeof item.name === "string" && item.name ? item.name : slug); }
    }

    const card = order.payment_method === "card";
    // Stripe fee: the real one for this payment, else the fallback setting, else unknown
    let stripeFee = 0;
    let stripeMissing = 0;
    if (card) {
      const real = order.stripe_payment_intent && stripeFees ? stripeFees.get(order.stripe_payment_intent) : undefined;
      if (real != null) stripeFee = real;
      else if (fallbackStripe) stripeFee = total * (settings.stripe_fee_percent ?? 0) / 100 + (settings.stripe_fee_fixed ?? 0);
      else stripeMissing = 1;
    }

    for (const a of bucketsOf(dateISO)) {
      a.goods += goods;
      a.delivery += delivery;
      if (vatApply) a.vatGross += goods + delivery;
      a.cogs += cogs;
      a.missing += missingCount;
      if (!ro) { a.parcels += parcels; if (!card) a.cod += total; }   // Econt carries the Bulgarian parcels only
      if (card) { a.cards += 1; a.stripe += stripeFee; a.stripeMissing += stripeMissing; }
    }
    if (dateISO >= ytdStartISO) ytdRevenue += goods + delivery;
  }

  const buildPeriod = (a: Acc, adSpend: number): PeriodTax => {
    const goods_revenue    = r2(a.goods);
    const delivery_revenue = r2(a.delivery);
    const gross            = r2(a.goods + a.delivery);
    const vat              = settings.vat_registered ? r2(a.vatGross * settings.vat_rate / (100 + settings.vat_rate)) : 0;
    const net_revenue      = r2(gross - vat);
    const cogs             = r2(a.cogs);
    const ad               = r2(adSpend);
    const econtDelivery    = settings.econt_cost_per_parcel != null ? r2(a.parcels * settings.econt_cost_per_parcel) : null;
    const econtCod         = settings.econt_cod_fee_percent != null ? r2(a.cod * settings.econt_cod_fee_percent / 100) : null;
    const returnsCost      = settings.return_cost_per_parcel != null ? r2(a.returns * settings.return_cost_per_parcel) : null;
    const stripe           = stripeSource === "none" && a.cards > 0 ? null : r2(a.stripe);
    const pbt  = r2(net_revenue - cogs - ad - (econtDelivery ?? 0) - (econtCod ?? 0) - (returnsCost ?? 0) - (stripe ?? 0));
    const corp = pbt > 0 ? r2(pbt * settings.corporate_tax_rate / 100) : 0;
    const pat  = r2(pbt - corp);
    const div  = pat > 0 ? r2(pat * settings.dividend_tax_rate / 100) : 0;
    return {
      goods_revenue, delivery_revenue, gross_revenue: gross, vat, net_revenue, cogs, ad_spend: ad,
      parcels: a.parcels, econt_delivery: econtDelivery, cod_collected: r2(a.cod), econt_cod_fee: econtCod,
      returns_count: a.returns, returns_cost: returnsCost,
      card_orders: a.cards, stripe_fees: stripe, stripe_fee_orders_missing: a.stripeMissing,
      profit_before_tax: pbt, corporate_tax: corp, profit_after_tax: pat, dividend_tax: div, net_to_owner: r2(pat - div),
      missing_costs_count: a.missing,
    };
  };

  return {
    settings,
    current_month: buildPeriod(acc.cur,  spend?.current_month.spend ?? 0),
    last_month:    buildPeriod(acc.prev, spend?.last_month.spend    ?? 0),
    all_time:      buildPeriod(acc.all,  spend?.all_time.spend      ?? 0),
    ytd_taxable_revenue: r2(ytdRevenue),
    missing_cost_names: Array.from(missingNames).slice(0, 20),
    schema: { settings_table: tableExists, unit_cost_column: unitCostColumn },
    stripe_source: stripeSource,
  };
}
