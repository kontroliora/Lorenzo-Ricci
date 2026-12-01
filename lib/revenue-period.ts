import { supabaseAdmin } from "@/lib/supabase-admin";
import { isOwner } from "@/lib/admin-auth";
import { EUR_RON } from "@/lib/ro/config";
import { isUnpaidCardAttempt, isReturn, complaintAmountOf } from "@/lib/order-status";
import { isPaidCard } from "@/lib/payments";
import { sofiaDay, shiftDay } from "@/lib/sofia-time";
import { getSpendForDays } from "@/lib/roas";
import { MAIN_SITE_FILTER } from "./source-site";

// ── Оборот по период (owner, 01.12.2026) ─────────────────────────────────────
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
  collected: number;     // money actually in: delivered (COD received) + paid by card, minus рекламации given back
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
type Row = {
  status: string; total: number | null; shipping_cost: number | null; excluded_from_stock: boolean | null;
  payment_method?: string | null; payment_status?: string | null; ship_country?: string | null; created_at: string;
  complaint_at?: string | null; complaint_amount?: number | null; complaint_state?: string | null;
};
type Counted = { day: string; status: string; eur: number; ship: number; paid: boolean; complaint: number };

async function readOrders(): Promise<Row[]> {
  const sb = supabaseAdmin();
  const base = "status, total, shipping_cost, excluded_from_stock, payment_method, payment_status, ship_country, created_at";
  // Without the рекламации columns (orders_complaints.sql not run) the figures are simply without them.
  for (const cols of [`${base}, complaint_at, complaint_amount, complaint_state`, base]) {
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

function totals(list: Counted[]): Totals {
  const t: Totals = { ordered: 0, shipping: 0, collected: 0, refused: 0, refusedCount: 0, open: 0, openCount: 0, complaints: 0, count: 0, avg: 0 };
  for (const o of list) {
    t.count++; t.ordered += o.eur; t.shipping += o.ship;
    if (o.status === "cancelled" || isReturn(o.status)) { t.refused += o.eur; t.refusedCount++; }
    else if (o.status === "completed" || o.paid) { t.collected += o.eur - o.complaint; t.complaints += o.complaint; }
    else { t.open += o.eur; t.openCount++; }
  }
  for (const k of ["ordered", "shipping", "collected", "refused", "open", "complaints"] as const) t[k] = r2(t[k]);
  t.avg = t.count ? r2(t.ordered / t.count) : 0;
  return t;
}

/** Owner only (null for anyone else). */
export async function getPeriodRevenue(sp: Record<string, string | string[] | undefined>): Promise<PeriodRevenue | null> {
  if (!(await isOwner())) return null;
  const today = sofiaDay();
  const period = resolvePeriod(sp, today);

  const rows = await readOrders();
  const orders: Counted[] = rows
    .filter((r) => !r.excluded_from_stock && !isUnpaidCardAttempt(r))
    .map((r) => {
      const rate = r.ship_country === "RO" ? EUR_RON : 1;
      return {
        day: sofiaDay(new Date(r.created_at)),
        status: r.status,
        eur: (Number(r.total) || 0) / rate,
        ship: (Number(r.shipping_cost) || 0) / rate,
        paid: isPaidCard(r),
        complaint: r.status === "completed" ? complaintAmountOf(r as never) / rate : 0,
      };
    });

  const inRange = (a: string, b: string) => orders.filter((o) => o.day >= a && o.day <= b);
  const curList = inRange(period.from, period.to);

  const byMonth = new Map<string, Counted[]>();
  for (const o of orders) { const m = o.day.slice(0, 7); (byMonth.get(m) ?? byMonth.set(m, []).get(m)!).push(o); }
  const months = [...byMonth.keys()].sort().reverse().map((m) => ({ month: m, label: monthLabel(m), ...totals(byMonth.get(m)!) }));

  // Chart: one bar per day, per week (Monday start) when the period is longer than 90 days.
  const weekly = daysBetween(period.from, period.to) > 90;
  const weekStart = (d: string) => { const wd = (new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7; return shiftDay(d, wd); };
  const points: ChartPoint[] = [];
  const idx = new Map<string, ChartPoint>();
  for (let d = weekly ? weekStart(period.from) : period.from, g = 0; d <= period.to && g < 2000; d = weekly ? shiftDay(d, -7) : nextDay(d), g++) {
    const p: ChartPoint = { day: d, label: weekly ? `седм. от ${dm(d < period.from ? period.from : d)}` : dm(d), ordered: 0, collected: 0, count: 0 };
    points.push(p); idx.set(d, p);
  }
  for (const o of curList) {
    const p = idx.get(weekly ? weekStart(o.day) : o.day);
    if (!p) continue;
    p.ordered += o.eur; p.count++;
    if (!(o.status === "cancelled" || isReturn(o.status)) && (o.status === "completed" || o.paid)) p.collected += o.eur - o.complaint;
  }
  for (const p of points) { p.ordered = r2(p.ordered); p.collected = r2(p.collected); }

  const [sc, sp2] = await Promise.all([
    getSpendForDays(period.from, period.to).catch(() => null),
    getSpendForDays(period.prevFrom, period.prevTo).catch(() => null),
  ]);

  return {
    period, today,
    cur: totals(curList),
    prev: totals(inRange(period.prevFrom, period.prevTo)),
    months,
    chart: { weekly, points },
    spend: { cur: sc, prev: sp2 },
  };
}
