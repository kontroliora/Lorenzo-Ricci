// Реалните пари от Еконт (owner, 13.12.2026). READ ONLY towards Econt: getShipmentStatuses for the waybills of Lorenzo Ricci orders,
// stored per waybill in econt_money (supabase/econt_money.sql). Nothing on an order or a label is changed here.
//
// Per waybill we keep what Econt itself says: the COD the customer paid (cdCollectedAmount/Time), what Econt paid out to us
// (cdPaidAmount/Time), and what the waybill costs US (senderDueAmount). A refused parcel comes back on a NEW waybill
// (nextShipments): that one is stored as kind 'return' and its whole price is ours.
// A row is "final" once nothing about its money can change any more; final rows are not asked again.

import type { SupabaseClient } from "@supabase/supabase-js";
import { getRawStatuses } from "@/lib/econt";
import { MAIN_SITE_FILTER } from "@/lib/source-site";

const BGN_PER_EUR = 1.95583;
const DAY = 86_400_000;
export const ECONT_MONEY_SINCE = "2026-08-01T00:00:00Z";   // older orders are not synced
const MAX_PER_RUN = 600;                                     // waybills asked per run (Econt: 20 per call)

type Raw = Record<string, unknown>;
const num = (v: unknown): number | null => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const iso = (v: unknown): string | null => { const n = num(v); return n && n > 0 ? new Date(n).toISOString() : null; };
const digits = (s: unknown) => String(s ?? "").replace(/\D/g, "");
const okAwb = (d: string) => /^\d{10,14}$/.test(d);

/** Amount in € (Econt answers in the waybill's currency; BGN only for old waybills). */
function eur(v: unknown, currency: unknown): number | null {
  const n = num(v);
  if (n == null) return null;
  return String(currency ?? "").toUpperCase() === "BGN" ? Math.round((n / BGN_PER_EUR) * 100) / 100 : n;
}

export type EcontMoneyRow = {
  shipment_number: string; order_id: number | null; kind: "out" | "return"; parent_number: string | null; short_status: string | null;
  send_at: string | null; delivered_at: string | null; cod_collected: number | null; cod_collected_at: string | null;
  cod_paid: number | null; cod_paid_at: string | null; sender_due: number | null; receiver_due: number | null; total_price: number | null;
  currency: string | null; final: boolean; fetched_at: string;
};

function rowOf(n: string, s: Raw, orderId: number | null, kind: "out" | "return", parent: string | null, createdAt: string | null): EcontMoneyRow {
  const cur = (s.cdCollectedCurrency ?? s.cdPaidCurrency ?? s.currency ?? null) as string | null;
  const priceCur = (s.currency ?? s.senderDueCurrency ?? cur) as string | null;
  const short = s.shortDeliveryStatus == null ? null : String(s.shortDeliveryStatus);
  const delivered = iso(s.deliveryTime);
  const codAmount = num(s.codAmount ?? (s.services as Raw[] | undefined)?.find?.((x) => String(x?.type ?? "").toUpperCase() === "CD")?.amount);
  const r: EcontMoneyRow = {
    shipment_number: n, order_id: orderId, kind, parent_number: parent, short_status: short,
    send_at: iso(s.sendTime), delivered_at: delivered,
    cod_collected: eur(s.cdCollectedAmount, cur), cod_collected_at: iso(s.cdCollectedTime),
    cod_paid: eur(s.cdPaidAmount, s.cdPaidCurrency ?? cur), cod_paid_at: iso(s.cdPaidTime),
    sender_due: eur(s.senderDueAmount, priceCur), receiver_due: eur(s.receiverDueAmount, priceCur), total_price: eur(s.totalPrice, priceCur),
    currency: cur ?? priceCur, final: false, fetched_at: new Date().toISOString(),
  };
  const age = createdAt ? Date.now() - Date.parse(createdAt) : 0;
  const returned = /върнат/i.test(short ?? "");
  const nexts = Array.isArray(s.nextShipments) ? (s.nextShipments as unknown[]) : [];
  if (kind === "return") r.final = !!delivered && Date.now() - Date.parse(delivered) > 3 * DAY;
  else if (r.cod_paid_at) r.final = true;                                    // money paid out: nothing changes any more
  else if (delivered && !codAmount && !r.cod_collected) r.final = Date.now() - Date.parse(delivered) > 3 * DAY;   // no COD (card / €0)
  else if (returned && nexts.length === 0) r.final = age > 45 * DAY;
  if (age > 120 * DAY) r.final = true;                                       // never ask about a waybill forever
  return r;
}

/** Waybill numbers of LR orders since ECONT_MONEY_SINCE: orders.tracking_number / econt_shipment_number + order_shipments (mixed). */
async function waybillsToCheck(sb: SupabaseClient): Promise<{ n: string; orderId: number; createdAt: string }[]> {
  const out = new Map<string, { n: string; orderId: number; createdAt: string }>();
  const created = new Map<number, string>();
  for (let from = 0; from < 100_000; from += 1000) {
    const q = await sb.from("orders").select("id, created_at, tracking_number, econt_shipment_number")
      .or(MAIN_SITE_FILTER).gte("created_at", ECONT_MONEY_SINCE).order("id").range(from, from + 999);
    if (q.error) throw new Error(`orders: ${q.error.message}`);
    for (const o of (q.data ?? []) as { id: number; created_at: string; tracking_number: string | null; econt_shipment_number: string | null }[]) {
      created.set(o.id, o.created_at);
      for (const a of [o.tracking_number, o.econt_shipment_number]) { const d = digits(a); if (okAwb(d)) out.set(d, { n: d, orderId: o.id, createdAt: o.created_at }); }
    }
    if ((q.data ?? []).length < 1000) break;
  }
  const ids = [...created.keys()];
  for (let i = 0; i < ids.length; i += 300) {
    const q = await sb.from("order_shipments").select("order_id, tracking_number, econt_shipment_number").in("order_id", ids.slice(i, i + 300));
    if (q.error) break;   // table missing: the orders' own numbers are enough
    for (const s of (q.data ?? []) as { order_id: number; tracking_number: string | null; econt_shipment_number: string | null }[])
      for (const a of [s.tracking_number, s.econt_shipment_number]) { const d = digits(a); if (okAwb(d)) out.set(d, { n: d, orderId: s.order_id, createdAt: created.get(s.order_id)! }); }
  }
  return [...out.values()];
}

export type EcontMoneySync = { ok: boolean; asked: number; stored: number; returns: number; left: number; error?: string };

/** One run: the waybills that are not final yet (new ones first), at most MAX_PER_RUN, plus the return waybills they point to. */
export async function syncEcontMoney(sb: SupabaseClient, opts: { limit?: number } = {}): Promise<EcontMoneySync> {
  const limit = Math.max(1, Math.min(opts.limit ?? MAX_PER_RUN, 2000));
  const all = await waybillsToCheck(sb);
  const finalSet = new Set<string>();
  const known = new Map<string, string>();   // number -> fetched_at
  for (let from = 0; from < 100_000; from += 1000) {
    const q = await sb.from("econt_money").select("shipment_number, final, fetched_at").range(from, from + 999);
    if (q.error) return { ok: false, asked: 0, stored: 0, returns: 0, left: all.length, error: `econt_money: ${q.error.message} (пусни supabase/econt_money.sql)` };
    for (const r of (q.data ?? []) as { shipment_number: string; final: boolean; fetched_at: string }[]) { known.set(r.shipment_number, r.fetched_at); if (r.final) finalSet.add(r.shipment_number); }
    if ((q.data ?? []).length < 1000) break;
  }
  // never asked first, then the longest unchecked
  const todo = all.filter((w) => !finalSet.has(w.n))
    .sort((a, b) => (known.has(a.n) ? 1 : 0) - (known.has(b.n) ? 1 : 0) || String(known.get(a.n) ?? "").localeCompare(String(known.get(b.n) ?? "")));
  const batch = todo.slice(0, limit);
  if (!batch.length) return { ok: true, asked: 0, stored: 0, returns: 0, left: 0 };

  const statuses = await getRawStatuses(batch.map((w) => w.n), "lorenzo-ricci");
  const rows: EcontMoneyRow[] = [];
  const returnsAsk: { n: string; parent: string; orderId: number; createdAt: string }[] = [];
  for (const w of batch) {
    const s = statuses.get(w.n) as Raw | undefined;
    if (!s) continue;
    rows.push(rowOf(w.n, s, w.orderId, "out", null, w.createdAt));
    for (const nx of Array.isArray(s.nextShipments) ? (s.nextShipments as unknown[]) : []) {
      const d = digits(typeof nx === "object" && nx ? (nx as Raw).shipmentNumber ?? (nx as Raw).number : nx);
      if (okAwb(d) && !finalSet.has(d)) returnsAsk.push({ n: d, parent: w.n, orderId: w.orderId, createdAt: w.createdAt });
    }
  }
  if (returnsAsk.length) {
    const rs = await getRawStatuses(returnsAsk.map((r) => r.n), "lorenzo-ricci");
    for (const r of returnsAsk) { const s = rs.get(r.n) as Raw | undefined; if (s) rows.push(rowOf(r.n, s, r.orderId, "return", r.parent, r.createdAt)); }
  }
  for (let i = 0; i < rows.length; i += 500) {
    const up = await sb.from("econt_money").upsert(rows.slice(i, i + 500), { onConflict: "shipment_number" });
    if (up.error) return { ok: false, asked: batch.length, stored: i, returns: returnsAsk.length, left: todo.length - batch.length, error: up.error.message };
  }
  return { ok: true, asked: batch.length, stored: rows.length, returns: returnsAsk.length, left: todo.length - batch.length };
}

/** For the Оборот tab: every stored row (owner only callers). null = the table does not exist yet. */
export async function readEcontMoney(sb: SupabaseClient): Promise<EcontMoneyRow[] | null> {
  const rows: EcontMoneyRow[] = [];
  for (let from = 0; from < 200_000; from += 1000) {
    const q = await sb.from("econt_money").select("*").range(from, from + 999);
    if (q.error) return null;
    rows.push(...((q.data ?? []) as EcontMoneyRow[]));
    if ((q.data ?? []).length < 1000) break;
  }
  return rows;
}
