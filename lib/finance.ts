// Server-side finance summary: COGS, VAT, corporate tax, dividend tax.
// Owner-only. Called from revenue page.tsx and revenue actions.ts.

import { adminDb, getAdminSession } from "@/lib/supabase/admin-db";
import { allProducts } from "@/lib/products";
import { EUR_RON } from "@/lib/ro/config";
import { sofiaDay, sofiaMidnight } from "@/lib/sofia-time";
import type { ProductCategory } from "@/lib/types";
import type { SpendPeriods } from "@/lib/roas";

// ── Types ─────────────────────────────────────────────────────────────────────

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
};

export type PeriodTax = {
  gross_revenue: number;
  vat: number;
  net_revenue: number;
  cogs: number;
  ad_spend: number;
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
};

// ── Defaults ──────────────────────────────────────────────────────────────────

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
};

const r2 = (n: number) => Math.round(n * 100) / 100;

// ── Settings CRUD ─────────────────────────────────────────────────────────────

export async function getFinanceSettings(): Promise<FinanceSettings> {
  try {
    const sb = await adminDb();
    const { data, error } = await sb.from("finance_settings").select("*").single();
    if (error || !data) return { ...DEFAULT_SETTINGS };
    const d = data as Record<string, unknown>;
    return {
      vat_registered:           d.vat_registered != null ? Boolean(d.vat_registered) : true,
      vat_registration_date:    typeof d.vat_registration_date === "string" ? d.vat_registration_date : null,
      vat_rate:                 Number(d.vat_rate) || 20,
      corporate_tax_rate:       Number(d.corporate_tax_rate) || 10,
      dividend_tax_rate:        Number(d.dividend_tax_rate) || 5,
      default_cost_watches:     d.default_cost_watches != null ? Number(d.default_cost_watches) : null,
      default_cost_jewellery:   d.default_cost_jewellery != null ? Number(d.default_cost_jewellery) : null,
      default_cost_wallets:     d.default_cost_wallets != null ? Number(d.default_cost_wallets) : null,
      default_cost_cardholders: d.default_cost_cardholders != null ? Number(d.default_cost_cardholders) : null,
      default_cost_bags:        d.default_cost_bags != null ? Number(d.default_cost_bags) : null,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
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
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

// ── Finance Summary ───────────────────────────────────────────────────────────

type OrderForCogs = {
  items: { slug?: unknown; name?: unknown; quantity?: unknown; qty?: unknown; gift?: unknown; price?: unknown }[] | null;
  total: number | null;
  shipping_cost: number | null;
  ship_country: string | null;
  completed_at: string | null;
  created_at: string;
  excluded_from_stock: boolean | null;
};

function sofiaMonthStr(isoDate: string): string {
  const p = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Sofia", year: "numeric", month: "2-digit",
  }).formatToParts(new Date(isoDate));
  const y = p.find((x) => x.type === "year")?.value ?? "0000";
  const m = p.find((x) => x.type === "month")?.value ?? "00";
  return `${y}-${m}`;
}

/** Server-only. Returns null if not owner or on DB error. */
export async function getFinanceSummary(spend?: SpendPeriods | null): Promise<FinanceSummary | null> {
  if ((await getAdminSession())?.role !== "owner") return null;

  const [settings, dbResult] = await Promise.all([
    getFinanceSettings(),
    (async () => {
      const sb = await adminDb();
      const [ordersRes, costsRes] = await Promise.all([
        sb.from("orders")
          .select("items, total, shipping_cost, ship_country, completed_at, created_at, excluded_from_stock")
          .eq("status", "completed"),
        sb.from("wallet_inventory").select("slug, unit_cost"),
      ]);
      return {
        orders: (ordersRes.data ?? []) as unknown as OrderForCogs[],
        costs: (costsRes.data ?? []) as { slug: string; unit_cost: number | null }[],
      };
    })(),
  ]);

  // slug → explicit unit_cost (from DB)
  const dbCostMap = new Map<string, number>(
    dbResult.costs
      .filter((r) => r.unit_cost != null)
      .map((r) => [r.slug, Number(r.unit_cost)])
  );

  // slug → product category (from TypeScript catalog)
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

  // Sofia calendar-month keys
  const today = sofiaDay();
  const curMonthKey = today.slice(0, 7);                          // "2026-11"
  const [y, m] = curMonthKey.split("-").map(Number);
  const prevMonthKey = m === 1
    ? `${y - 1}-12`
    : `${y}-${String(m - 1).padStart(2, "0")}`;                   // "2026-10"

  // YTD: Jan 1 of the current Sofia year
  const ytdStartISO = sofiaMidnight(`${today.slice(0, 4)}-01-01`).toISOString();
  const vatDate = settings.vat_registration_date;

  // Accumulator per period
  type Acc = { gross: number; vatGross: number; cogs: number; missing: number };
  const zero = (): Acc => ({ gross: 0, vatGross: 0, cogs: 0, missing: 0 });
  const acc = { cur: zero(), prev: zero(), all: zero() };
  let ytdRevenue = 0;

  const missingSlugs = new Set<string>();
  const missingNames = new Set<string>();

  for (const order of dbResult.orders) {
    if (order.excluded_from_stock) continue;
    const dateISO = order.completed_at ?? order.created_at;
    const sofiaMon = sofiaMonthStr(dateISO);

    // Goods revenue in EUR
    const goods = (Number(order.total) || 0) - (Number(order.shipping_cost) || 0);
    const rev = order.ship_country === "RO" ? goods / EUR_RON : goods;

    const vatApply = settings.vat_registered && (!vatDate || dateISO.slice(0, 10) >= vatDate);

    // COGS for this order
    let cogs = 0;
    let missingCount = 0;
    if (Array.isArray(order.items)) {
      for (const item of order.items) {
        const slug = typeof item.slug === "string" ? item.slug : "";
        if (!slug) continue;
        const qty = Math.max(1, Math.floor(Number(item.quantity ?? item.qty ?? 1)) || 1);
        const cost = resolveUnitCost(slug);
        if (cost != null) {
          cogs += qty * cost;
        } else {
          missingCount++;
          missingSlugs.add(slug);
          const name = typeof item.name === "string" && item.name ? item.name : slug;
          missingNames.add(name);
        }
      }
    }
    cogs = r2(cogs);

    const addTo = (a: Acc) => {
      a.gross    += rev;
      if (vatApply) a.vatGross += rev;
      a.cogs     += cogs;
      a.missing  += missingCount;
    };

    if (sofiaMon === curMonthKey)  addTo(acc.cur);
    if (sofiaMon === prevMonthKey) addTo(acc.prev);
    addTo(acc.all);

    if (dateISO >= ytdStartISO) ytdRevenue += rev;
  }

  const buildPeriod = (a: Acc, adSpend: number): PeriodTax => {
    const gross       = r2(a.gross);
    const vat         = settings.vat_registered
      ? r2(a.vatGross * settings.vat_rate / (100 + settings.vat_rate))
      : 0;
    const net_revenue = r2(gross - vat);
    const cogs        = r2(a.cogs);
    const ad          = r2(adSpend);
    const pbt         = r2(net_revenue - cogs - ad);
    const corp        = pbt > 0 ? r2(pbt * settings.corporate_tax_rate / 100) : 0;
    const pat         = r2(pbt - corp);
    const div         = pat > 0 ? r2(pat * settings.dividend_tax_rate / 100) : 0;
    const net         = r2(pat - div);
    return {
      gross_revenue:        gross,
      vat,
      net_revenue,
      cogs,
      ad_spend:             ad,
      profit_before_tax:    pbt,
      corporate_tax:        corp,
      profit_after_tax:     pat,
      dividend_tax:         div,
      net_to_owner:         net,
      missing_costs_count:  a.missing,
    };
  };

  return {
    settings,
    current_month: buildPeriod(acc.cur,  spend?.current_month.spend ?? 0),
    last_month:    buildPeriod(acc.prev, spend?.last_month.spend    ?? 0),
    all_time:      buildPeriod(acc.all,  spend?.all_time.spend      ?? 0),
    ytd_taxable_revenue: r2(ytdRevenue),
    missing_cost_names: Array.from(missingNames).slice(0, 20),
  };
}
