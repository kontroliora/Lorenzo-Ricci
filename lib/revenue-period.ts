import { supabaseAdmin } from "@/lib/supabase-admin";
import { isOwner } from "@/lib/admin-auth";
import { EUR_RON } from "@/lib/ro/config";
import { isUnpaidCardAttempt, isReturn, complaintAmountOf } from "@/lib/order-status";
import { isPaidCard } from "@/lib/payments";
import { sofiaDay, shiftDay } from "@/lib/sofia-time";
import { getSpendForDays } from "@/lib/roas";
import { MAIN_SITE_FILTER } from "./source-site";
import { readEcontMoney, type EcontMoneyRow } from "@/lib/econt-money";
import { readFinanceSettings, getUnitCostResolver, readStripeFees } from "@/lib/finance";

// ── Оборот по период (owner, 01.12.2026) ─────────────────────────────────────
// 13.12.2026 (owner: "искам да са реално изкараните пари"): "collected" and the profit are now REAL MONEY by the day it came in:
//   наложен платеж = what Econt says it paid out to us (econt_money.cod_paid_at, the amount the customer paid), card = paid_at.
//   Not yet synced from Econt -> the delivered order by its delivery day, counted as an estimate and shown as such.
// The rest (поръчан, отказан, брой, среден) stays by the ORDER date, as below.
// Every figure here is by the ORDER date (created_at, Europe/Sofia day 00:00–23:59), so a period's "поръчан", "събран" and "отказан"
// are the same orders followed to their outcome. The blocks further down the Оборот page stay by the DELIVERY date (owner_revenue()).
// Which orders count: the same rule as the ROAS tab — not marked fake/test (excluded_from_stock) and not an unpaid card attempt.
// Money: `total` = goods + shipping (paid shipping €5 since 01.12.2026). Romanian orders are in lei and come in at EUR_RON.

export type PeriodKey = "today" | "yesterday" | "7d" | "30d" | "this_month" | "last_month" | "this_year" | "custom" | "month";

export type Period = {
  key: PeriodKey;
  label: string;         // "Ноември 2026", "Последни 7 дни" ...
  from: string;          // Sofia day, inclusive (YYYY-MM-DD)
  to: string;            // Sofia day, inclusive
  prevFrom: string;
  prevTo: string;
  prevLabel: string;
  month?: string;        // YYYY-MM when a single calendar month is shown
};

export type Totals = {
  ordered: number;       // every counted order, € incl. shipping
  shipping: number;      // shipping inside `ordered`
  collected: number;     // REAL money in during the period (by the day it came in): COD paid out by Econt + card payments − рекламации
  collectedCod: number;  // of it: наложен платеж paid out by Econt (or estimated, see estimated*)
  collectedCard: number; // of it: card payments
  estimated: number;     // of collectedCod: delivered orders not yet confirmed by Econt's payout data (delivery day, order total)
  estimatedCount: number;
  atEcont: number;       // collected by Econt from the customer in the period, not paid out to us yet
  refused: number;       // cancelled + not collected / returned
  refusedCount: number;
  open: number;          // still in progress: new / confirmed / shipped and not yet paid
  openCount: number;
  complaints: number;    // рекламации money returned (already taken off `collected`)
  count: number;
  avg: number;           // ordered / count
};

export type ChartPoint = { day: string; label: string; ordered: number; collected: number; count: number };

export type PeriodRevenue = {
  period: Period;
  today: string;
  cur: Totals;
  prev: Totals;
  months: ({ month: string; label: string } & Totals)[];   // newest first, only months with orders
  chart: { weekly: boolean; points: ChartPoint[] };
  spend: { cur: number | null; prev: number | null };       // ad spend (same source as the ROAS tab); null = not available
  profit: Profit;                                            // real-money profit of the period
  econtSynced: boolean;                                      // econt_money exists and has rows
};

/** Profit of the period on the money that really came in (owner, 13.12.2026). null = that cost is unknown (not in the data). */
export type Profit = {
  income: number;          // = cur.collected
  vat: number;             // output VAT inside income (registered) minus the VAT inside Econt's charges
  vatOut: number;
  vatIn: number;
  cogs: number;            // cost of the goods of the orders whose money came in
  cogsMissing: number;     // items without a cost price
  ads: number | null;
  econt: number | null;    // Econt's charges for waybills sent in the period (without VAT when registered), real from Econt
  econtWaybills: number;
  econtReturns: number;    // of econtWaybills: return waybills
  econtUnknown: number;    // waybills sent in the period without Econt price data yet
  returnsEstimate: number; // refused parcels without Econt data: return_cost_per_parcel each (as before)
  stripe: number | null;
  stripeMissing: number;
  beforeTax: number;
  corpTax: number;
  afterTax: number;
  dividendTax: number;
  toOwner: number;
  rates: { vat: number; corp: number; div: number; vatRegistered: boolean };
};

export const MONTHS_BG = ["Януари", "Февруари", "Март", "Април", "Май", "Юни", "Юли", "Август", "Септември", "Октомври", "Ноември", "Декември"];
const MON_SHORT = ["яну", "фев", "мар", "апр", "май", "юни", "юли", "авг", "сеп", "окт", "ное", "дек"];

export const monthLabel = (ym: string) => `${MONTHS_BG[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const dm = (d: string) => `${Number(d.slice(8, 10))} ${MON_SHORT[Number(d.slice(5, 7)) - 1]}`;
const dmy = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
const nextDay = (d: string) => shiftDay(d, -1);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000) + 1;   // inclusive
const lastOfMonth = (ym: string) => { const [y, m] = ym.split("-").map(Number); return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`; };
const prevMonth = (ym: string) => { const [y, m] = ym.split("-").map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`; };
const isDay = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const isMonth = (s: unknown): s is string => typeof s === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);

/** Builds the period from the page's search params (?p=…&m=YYYY-MM&from=…&to=…). Default: this month. */
export function resolvePeriod(sp: Record<string, string | string[] | undefined>, today = sofiaDay()): Period {
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : sp[k]) as string | undefined;
  const p = one("p") as PeriodKey | undefined;
  const curMonth = today.slice(0, 7);

  const monthPeriod = (ym: string, key: PeriodKey, label?: string): Period => {
    const pm = prevMonth(ym);
    return { key, label: label ?? monthLabel(ym), month: ym, from: `${ym}-01`, to: ym === curMonth ? today : lastOfMonth(ym),
      prevFrom: `${pm}-01`, prevTo: lastOfMonth(pm), prevLabel: monthLabel(pm) };
  };
  const rolling = (key: PeriodKey, label: string, from: string, to: string): Period => {
    const n = daysBetween(from, to);
    const prevTo = shiftDay(from, 1), prevFrom = shiftDay(from, n);
    return { key, label, from, to, prevFrom, prevTo, prevLabel: n === 1 ? dmy(prevFrom) : `${dm(prevFrom)} – ${dm(prevTo)}` };
  };

  switch (p) {
    case "today": return { ...rolling("today", "Днес", today, today), prevLabel: "вчера" };
    case "yesterday": { const y = shiftDay(today, 1); return { ...rolling("yesterday", "Вчера", y, y), prevLabel: "онзи ден" }; }
    case "7d": return { ...rolling("7d", "Последни 7 дни", shiftDay(today, 6), today), prevLabel: "предишните 7 дни" };
    case "30d": return { ...rolling("30d", "Последни 30 дни", shiftDay(today, 29), today), prevLabel: "предишните 30 дни" };
    case "last_month": return monthPeriod(prevMonth(curMonth), "last_month");
    case "month": {
      const m = one("m");
      if (isMonth(m) && m <= curMonth) return m === curMonth ? thisMonth() : monthPeriod(m, "month");
      return thisMonth();
    }
    case "this_year": {
      const y = Number(today.slice(0, 4));
      const prevTo = `${y - 1}${today.slice(4)}`.replace(/-02-29$/, "-02-28");
      return { key: "this_year", label: `${y} г. (до днес)`, from: `${y}-01-01`, to: today, prevFrom: `${y - 1}-01-01`, prevTo, prevLabel: `01.01 – ${dmy(prevTo).slice(0, 5)}.${y - 1}` };
    }
    case "custom": {
      let from = one("from"), to = one("to");
      if (!isDay(from) || !isDay(to)) return thisMonth();
      if (from > to) [from, to] = [to, from];
      if (to > today) to = today;
      if (from > today) from = today;
      return rolling("custom", from === to ? dmy(from) : `${dmy(from)} – ${dmy(to)}`, from, to);
    }
    default: return thisMonth();
  }

  // This month so far vs the SAME days of last month (1..N), so a half month is not compared with a whole one.
  function thisMonth(): Period {
    const pm = prevMonth(curMonth);
    const n = Number(today.slice(8, 10));
    const pmLast = lastOfMonth(pm);
    const prevTo = `${pm}-${String(Math.min(n, Number(pmLast.slice(8, 10)))).padStart(2, "0")}`;
    return { key: "this_month", label: monthLabel(curMonth), month: curMonth, from: `${curMonth}-01`, to: today,
      prevFrom: `${pm}-01`, prevTo, prevLabel: `${monthLabel(pm)}, 1–${Number(prevTo.slice(8, 10))}` };
  }
}

// ── Orders ───────────────────────────────────────────────────────────────────
type Item = { slug?: unknown; quantity?: unknown; qty?: unknown };
type Row = {
  id: number; status: string; total: number | null; shipping_cost: number | null; excluded_from_stock: boolean | null;
  payment_method?: string | null; payment_status?: string | null; ship_country?: string | null; created_at: string;
  completed_at?: string | null; paid_at?: string | null; returning_at?: string | null; stripe_payment_intent?: string | null; items?: Item[] | null;
  complaint_at?: string | null; complaint_amount?: number | null; complaint_state?: string | null;
};
type Counted = { day: string; status: string; eur: number; ship: number };
/** One amount of money that came in (or went back) on a day. */
type Money = { day: string; amount: number; kind: "cod" | "card" | "est" | "complaint" | "at_econt"; orderId: number };

async function readOrders(): Promise<Row[]> {
  const sb = supabaseAdmin();
  const base = "id, status, total, shipping_cost, excluded_from_stock, payment_method, payment_status, ship_country, created_at, completed_at";
  const extra = "paid_at, returning_at, stripe_payment_intent, items";
  // Without the рекламации columns (orders_complaints.sql not run) the figures are simply without them.
  for (const cols of [`${base}, ${extra}, complaint_at, complaint_amount, complaint_state`, `${base}, ${extra}`, base]) {
    const rows: Row[] = [];
    let failed = false;
    for (let from = 0; from < 200_000; from += 1000) {
      const q = await sb.from("orders").select(cols).or(MAIN_SITE_FILTER).order("created_at", { ascending: true }).range(from, from + 999);   // never CHRONOBG
      if (q.error) { failed = true; break; }
      rows.push(...((q.data ?? []) as unknown as Row[]));
      if ((q.data ?? []).length < 1000) break;
    }
    if (!failed) return rows;
  }
  throw new Error("orders read failed");
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const dayOf = (iso: string | null | undefined) => (iso ? sofiaDay(new Date(iso)) : null);

/** Money events of every order: COD by Econt's payout day, card by the payment day, рекламации by their day. */
function moneyOf(rows: Row[], econt: EcontMoneyRow[] | null): Money[] {
  const byOrder = new Map<number, EcontMoneyRow[]>();
  for (const e of econt ?? []) if (e.order_id != null && e.kind === "out") (byOrder.get(e.order_id) ?? byOrder.set(e.order_id, []).get(e.order_id)!).push(e);
  const out: Money[] = [];
  for (const r of rows) {
    const rate = r.ship_country === "RO" ? EUR_RON : 1;
    const total = (Number(r.total) || 0) / rate;
    const gone = r.status === "cancelled" || isReturn(r.status);
    if (isPaidCard(r)) {
      if (!gone) out.push({ day: dayOf(r.paid_at) ?? dayOf(r.created_at)!, amount: total, kind: "card", orderId: r.id });
    } else {
      const ws = (byOrder.get(r.id) ?? []).filter((w) => (w.cod_collected ?? 0) > 0);
      if (ws.length) {
        for (const w of ws) {
          if (w.cod_paid_at) out.push({ day: dayOf(w.cod_paid_at)!, amount: w.cod_collected!, kind: "cod", orderId: r.id });
          else if (w.cod_collected_at) out.push({ day: dayOf(w.cod_collected_at)!, amount: w.cod_collected!, kind: "at_econt", orderId: r.id });
        }
      } else if (r.status === "completed" && total > 0) {
        out.push({ day: dayOf(r.completed_at) ?? dayOf(r.created_at)!, amount: total, kind: "est", orderId: r.id });
      }
    }
    if (r.status === "completed") {
      const c = complaintAmountOf(r as never) / rate;
      if (c > 0) out.push({ day: dayOf(r.complaint_at) ?? dayOf(r.completed_at) ?? dayOf(r.created_at)!, amount: c, kind: "complaint", orderId: r.id });
    }
  }
  return out;
}

function totals(list: Counted[], money: Money[]): Totals {
  const t: Totals = { ordered: 0, shipping: 0, collected: 0, collectedCod: 0, collectedCard: 0, estimated: 0, estimatedCount: 0, atEcont: 0,
    refused: 0, refusedCount: 0, open: 0, openCount: 0, complaints: 0, count: 0, avg: 0 };
  for (const o of list) {
    t.count++; t.ordered += o.eur; t.shipping += o.ship;
    if (o.status === "cancelled" || isReturn(o.status)) { t.refused += o.eur; t.refusedCount++; }
    else if (o.status !== "completed") { t.open += o.eur; t.openCount++; }
  }
  for (const m of money) {
    if (m.kind === "cod") t.collectedCod += m.amount;
    else if (m.kind === "est") { t.collectedCod += m.amount; t.estimated += m.amount; t.estimatedCount++; }
    else if (m.kind === "card") t.collectedCard += m.amount;
    else if (m.kind === "complaint") t.complaints += m.amount;
    else if (m.kind === "at_econt") t.atEcont += m.amount;
  }
  t.collected = t.collectedCod + t.collectedCard - t.complaints;
  for (const k of ["ordered", "shipping", "collected", "collectedCod", "collectedCard", "estimated", "atEcont", "refused", "open", "complaints"] as const) t[k] = r2(t[k]);
  t.avg = t.count ? r2(t.ordered / t.count) : 0;
  return t;
}

/** Real-money profit of [from, to]. */
async function profitOf(from: string, to: string, cur: Totals, money: Money[], rows: Row[], econt: EcontMoneyRow[] | null, ads: number | null): Promise<Profit> {
  const { settings } = await readFinanceSettings();
  const cost = await getUnitCostResolver(settings).catch(() => (() => null) as (s: string) => number | null);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const inP = (d: string | null) => !!d && d >= from && d <= to;
  const regFrom = settings.vat_registration_date ?? "";
  const vatOn = settings.vat_registered && to >= regFrom;
  const vr = settings.vat_rate;

  // goods cost: the orders whose money came in during the period (each order once)
  const paidOrders = new Set(money.filter((m) => inP(m.day) && (m.kind === "cod" || m.kind === "est" || m.kind === "card")).map((m) => m.orderId));
  let cogs = 0, cogsMissing = 0;
  for (const id of paidOrders) for (const it of byId.get(id)?.items ?? []) {
    const slug = typeof it.slug === "string" ? it.slug : "";
    if (!slug) continue;
    const q = Math.max(1, Math.floor(Number(it.quantity ?? it.qty ?? 1)) || 1);
    const c = cost(slug);
    if (c == null) cogsMissing += q; else cogs += q * c;
  }

  // Econt: its own charges for the waybills sent in the period (ours: sender part of outbound, whole price of a return waybill)
  let econtGross = 0, econtWaybills = 0, econtReturns = 0, econtUnknown = 0;
  const withEcont = new Set<number>();
  for (const e of econt ?? []) {
    const d = dayOf(e.send_at);
    if (!inP(d)) continue;
    if (e.order_id != null) withEcont.add(e.order_id);
    const c = e.kind === "return" ? (e.total_price ?? (e.sender_due ?? 0) + (e.receiver_due ?? 0)) : e.sender_due;
    if (c == null) { econtUnknown++; continue; }
    econtGross += c; econtWaybills++; if (e.kind === "return") econtReturns++;
  }
  // refused parcels Econt has not told us about yet: the old flat estimate per parcel
  let returnsEstimate = 0;
  for (const r of rows) if (isReturn(r.status) && !withEcont.has(r.id) && inP(dayOf(r.returning_at)) && settings.return_cost_per_parcel != null) returnsEstimate += settings.return_cost_per_parcel;
  const econtNet = vatOn ? econtGross / (1 + vr / 100) : econtGross;

  // Stripe: the real fee of each card payment of the period
  const cardIds = money.filter((m) => inP(m.day) && m.kind === "card").map((m) => m.orderId);
  let stripe: number | null = 0, stripeMissing = 0;
  if (cardIds.length) {
    const first = cardIds.map((id) => byId.get(id)?.paid_at ?? byId.get(id)?.created_at ?? "").filter(Boolean).sort()[0] ?? null;
    const fees = await readStripeFees(first).catch(() => null);
    for (const id of cardIds) {
      const pi = byId.get(id)?.stripe_payment_intent;
      const f = pi && fees ? fees.get(pi) : undefined;
      if (f != null) stripe += f;
      else if (settings.stripe_fee_percent != null || settings.stripe_fee_fixed != null) stripe += (Number(byId.get(id)?.total) || 0) * (settings.stripe_fee_percent ?? 0) / 100 + (settings.stripe_fee_fixed ?? 0);
      else stripeMissing++;
    }
    if (stripeMissing === cardIds.length) stripe = null;
  }

  const income = cur.collected;
  const vatOut = vatOn ? income * vr / (100 + vr) : 0;
  const vatIn = vatOn ? econtGross - econtNet : 0;
  const vat = vatOut - vatIn;
  const econtLine = econt == null ? null : econtNet;
  const beforeTax = income - vatOut - cogs - (ads ?? 0) - econtNet - returnsEstimate - (stripe ?? 0);
  const corpTax = beforeTax > 0 ? beforeTax * settings.corporate_tax_rate / 100 : 0;
  const afterTax = beforeTax - corpTax;
  const dividendTax = afterTax > 0 ? afterTax * settings.dividend_tax_rate / 100 : 0;
  return {
    income: r2(income), vat: r2(vat), vatOut: r2(vatOut), vatIn: r2(vatIn), cogs: r2(cogs), cogsMissing, ads: ads == null ? null : r2(ads),
    econt: econtLine == null ? null : r2(econtLine), econtWaybills, econtReturns, econtUnknown, returnsEstimate: r2(returnsEstimate),
    stripe: stripe == null ? null : r2(stripe), stripeMissing,
    beforeTax: r2(beforeTax), corpTax: r2(corpTax), afterTax: r2(afterTax), dividendTax: r2(dividendTax), toOwner: r2(afterTax - dividendTax),
    rates: { vat: vr, corp: settings.corporate_tax_rate, div: settings.dividend_tax_rate, vatRegistered: vatOn },
  };
}

/** Owner only (null for anyone else). */
export async function getPeriodRevenue(sp: Record<string, string | string[] | undefined>): Promise<PeriodRevenue | null> {
  if (!(await isOwner())) return null;
  const today = sofiaDay();
  const period = resolvePeriod(sp, today);

  const [allRows, econt] = await Promise.all([readOrders(), readEcontMoney(supabaseAdmin()).catch(() => null)]);
  const rows = allRows.filter((r) => !r.excluded_from_stock && !isUnpaidCardAttempt(r));
  const orders: Counted[] = rows.map((r) => {
    const rate = r.ship_country === "RO" ? EUR_RON : 1;
    return { day: sofiaDay(new Date(r.created_at)), status: r.status, eur: (Number(r.total) || 0) / rate, ship: (Number(r.shipping_cost) || 0) / rate };
  });
  const money = moneyOf(rows, econt);

  const inRange = (a: string, b: string) => orders.filter((o) => o.day >= a && o.day <= b);
  const moneyIn = (a: string, b: string) => money.filter((m) => m.day >= a && m.day <= b);

  const byMonth = new Map<string, Counted[]>();
  for (const o of orders) { const m = o.day.slice(0, 7); (byMonth.get(m) ?? byMonth.set(m, []).get(m)!).push(o); }
  const moneyByMonth = new Map<string, Money[]>();
  for (const m of money) { const k = m.day.slice(0, 7); (moneyByMonth.get(k) ?? moneyByMonth.set(k, []).get(k)!).push(m); }
  const months = [...new Set([...byMonth.keys(), ...moneyByMonth.keys()])].filter((m) => m <= today.slice(0, 7)).sort().reverse()
    .map((m) => ({ month: m, label: monthLabel(m), ...totals(byMonth.get(m) ?? [], moneyByMonth.get(m) ?? []) }));

  // Chart: one bar per day, per week (Monday start) when the period is longer than 90 days.
  const weekly = daysBetween(period.from, period.to) > 90;
  const weekStart = (d: string) => { const wd = (new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7; return shiftDay(d, wd); };
  const points: ChartPoint[] = [];
  const idx = new Map<string, ChartPoint>();
  for (let d = weekly ? weekStart(period.from) : period.from, g = 0; d <= period.to && g < 2000; d = weekly ? shiftDay(d, -7) : nextDay(d), g++) {
    const p: ChartPoint = { day: d, label: weekly ? `седм. от ${dm(d < period.from ? period.from : d)}` : dm(d), ordered: 0, collected: 0, count: 0 };
    points.push(p); idx.set(d, p);
  }
  for (const o of inRange(period.from, period.to)) {
    const p = idx.get(weekly ? weekStart(o.day) : o.day);
    if (p) { p.ordered += o.eur; p.count++; }
  }
  for (const m of moneyIn(period.from, period.to)) {
    const p = idx.get(weekly ? weekStart(m.day) : m.day);
    if (!p) continue;
    if (m.kind === "cod" || m.kind === "est" || m.kind === "card") p.collected += m.amount;
    else if (m.kind === "complaint") p.collected -= m.amount;
  }
  for (const p of points) { p.ordered = r2(p.ordered); p.collected = r2(p.collected); }

  const [sc, sp2] = await Promise.all([
    getSpendForDays(period.from, period.to).catch(() => null),
    getSpendForDays(period.prevFrom, period.prevTo).catch(() => null),
  ]);

  const cur = totals(inRange(period.from, period.to), moneyIn(period.from, period.to));
  const profit = await profitOf(period.from, period.to, cur, money, rows, econt, sc);
  return {
    period, today, cur,
    prev: totals(inRange(period.prevFrom, period.prevTo), moneyIn(period.prevFrom, period.prevTo)),
    months,
    chart: { weekly, points },
    spend: { cur: sc, prev: sp2 },
    profit,
    econtSynced: !!econt && econt.length > 0,
  };
}
