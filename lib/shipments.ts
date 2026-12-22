// Пратки на поръчка (table order_shipments, supabase/order_shipments.sql) - the server side (owner, 01.12.2026).
// The split itself (who ships which line, how much each parcel collects) is the pure lib/shipment-split.ts.
//
// ensureShipments(order): the parcels of an order, created the first time they are needed (an order of one group = 1 row, a mixed
// one = 2). While NOTHING has happened to them yet (all 'pending', no label), they are re-made from the order's current lines, so an
// order edited in the panel never ships its old lines. Once a parcel has a label or has moved, it is never re-split.
// syncOrderFromShipments(order): the order becomes 'shipped' only when every live parcel is shipped; its tracking_number is the
// first parcel's AWB (old screens read it); every parcel cancelled -> the order is left to the panel's own cancel flow.

import type { SupabaseClient } from "@supabase/supabase-js";
import { splitOrder, type ShipGroupKey, type SplitLine, type SplitOrder } from "./shipment-split";

export type ShipmentStatus = "pending" | "shipped" | "delivered" | "cancelled" | "returning" | "returned" | "restocked";
export type ShipmentRow = {
  id: number;
  order_id: number;
  ship_group: ShipGroupKey;
  items: SplitLine[];
  goods_amount: number;
  shipping_amount: number;
  cod_amount: number;
  mixed: boolean;
  status: ShipmentStatus;
  return_kind?: string | null;
  econt_shipment_number?: string | null;
  econt_label_pdf_url?: string | null;
  econt_label_status?: string | null;
  econt_label_error?: string | null;
  econt_label_created_at?: string | null;
  econt_label_account?: string | null;
  tracking_number?: string | null;
  printed_at?: string | null;
  handed_over_at?: string | null;
  shipped_at?: string | null;
  delivered_at?: string | null;
  ship_email_sent_at?: string | null;
  uncollected_email_sent_at?: string | null;
  restocked_at?: string | null;
  return_received_at?: string | null;   // Econt has the return back: "чака проверка" (supabase/inventory_movements.sql)
  return_decision?: string | null;      // shelf | scrap
  updated_at?: string | null;
};
type OrderLike = SplitOrder & { id: number; status?: string | null; order_ref?: string | null; tracking_number?: string | null; return_kind?: string | null };

/** A parcel made for an order that has already moved (shipped by hand before parcels existed): it starts where the order is. */
const STATUS_OF_ORDER: Record<string, ShipmentStatus> = { cancelled: "cancelled", shipped: "shipped", completed: "delivered", returning: "returning", returned: "returned", restocked: "restocked" };

const LIVE: ShipmentStatus[] = ["pending", "shipped", "delivered", "returning", "returned", "restocked"];
const num = (v: unknown) => Math.round((Number(v) || 0) * 100) / 100;
const normalize = (r: Record<string, unknown>): ShipmentRow => ({
  ...(r as ShipmentRow),
  goods_amount: num(r.goods_amount), shipping_amount: num(r.shipping_amount), cod_amount: num(r.cod_amount),
  items: Array.isArray(r.items) ? (r.items as SplitLine[]) : [],
});

/** Is the table there? (supabase/order_shipments.sql not run yet = the app keeps the old one-parcel behaviour, never breaks.) */
let tableKnown: boolean | null = null;
export async function shipmentsEnabled(sb: SupabaseClient): Promise<boolean> {
  if (tableKnown !== null) return tableKnown;
  const { error } = await sb.from("order_shipments").select("id").limit(1);
  tableKnown = !error;
  if (error) console.warn("[shipments] order_shipments missing (supabase/order_shipments.sql not run):", error.message);
  return tableKnown;
}

export async function readShipments(sb: SupabaseClient, orderIds: number[]): Promise<Map<number, ShipmentRow[]>> {
  const out = new Map<number, ShipmentRow[]>();
  const ids = [...new Set(orderIds)];
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await sb.from("order_shipments").select("*").in("order_id", ids.slice(i, i + 200));
    if (error) throw new Error(`order_shipments: ${error.message}`);
    for (const r of (data ?? []) as Record<string, unknown>[]) {
      const s = normalize(r);
      out.set(s.order_id, [...(out.get(s.order_id) ?? []), s]);
    }
  }
  for (const list of out.values()) list.sort((a, b) => (a.ship_group === b.ship_group ? 0 : a.ship_group === "fulfillment" ? -1 : 1));
  return out;
}

export async function readShipment(sb: SupabaseClient, id: number): Promise<ShipmentRow | null> {
  const { data } = await sb.from("order_shipments").select("*").eq("id", id).maybeSingle();
  return data ? normalize(data as Record<string, unknown>) : null;
}

const untouched = (s: ShipmentRow) => s.status === "pending" && (s.econt_label_status ?? "none") === "none" && !s.handed_over_at && !s.tracking_number;
// A mixed order's delivery fee may sit on either parcel (who pays it is decided with Econt's prices, lib/shipment-split.ts
// withReceiver): the same goods with the fee moved is the SAME split, never a reason to re-make the parcels.
const c2 = (n: number) => Math.round(n * 100);
const sameSplit = (rows: ShipmentRow[], parts: ReturnType<typeof splitOrder>) =>
  rows.length === parts.length &&
  c2(rows.reduce((s, r) => s + r.shipping_amount, 0)) === c2(parts.reduce((s, p) => s + p.shipping, 0)) &&
  parts.every((p) => {
    const r = rows.find((x) => x.ship_group === p.group);
    if (!r || r.goods_amount !== p.goods || JSON.stringify(r.items) !== JSON.stringify(p.items)) return false;
    if (parts.length === 1 || p.cod === 0) return r.cod_amount === p.cod && r.shipping_amount === p.shipping;
    return c2(r.cod_amount - r.shipping_amount) === c2(p.cod - p.shipping);
  });

/** The parcels of one order (created / refreshed while untouched). Never for an unpaid card attempt. */
export async function ensureShipments(sb: SupabaseClient, o: OrderLike): Promise<ShipmentRow[]> {
  if (o.status === "pending_payment") return [];
  const have = (await readShipments(sb, [o.id])).get(o.id) ?? [];
  const parts = splitOrder(o);
  if (have.length && (!have.every(untouched) || sameSplit(have, parts))) return have;
  if (have.length) await sb.from("order_shipments").delete().eq("order_id", o.id).eq("status", "pending").eq("econt_label_status", "none");
  const moved = STATUS_OF_ORDER[String(o.status ?? "")];
  const rows = parts.map((p) => ({
    order_id: o.id, ship_group: p.group, items: p.items, goods_amount: p.goods, shipping_amount: p.shipping, cod_amount: p.cod, mixed: p.mixed,
    status: moved ?? "pending",
    // an order shipped before it had parcels: its one AWB goes on its one parcel (a mixed one stays without: it is per parcel)
    ...(moved && moved !== "cancelled" && parts.length === 1 && o.tracking_number ? { tracking_number: o.tracking_number } : {}),
    ...(moved && parts.length === 1 && o.return_kind ? { return_kind: o.return_kind } : {}),
  }));
  // a parallel call may have inserted them a millisecond ago: the unique (order_id, ship_group) makes this a no-op then
  const { error } = await sb.from("order_shipments").upsert(rows, { onConflict: "order_id,ship_group", ignoreDuplicates: true });
  if (error) throw new Error(`order_shipments insert: ${error.message}`);
  return (await readShipments(sb, [o.id])).get(o.id) ?? [];
}

/** ensureShipments for many orders at once (the panels): one read, inserts only for orders without parcels. */
export async function ensureShipmentsMany(sb: SupabaseClient, orders: OrderLike[]): Promise<Map<number, ShipmentRow[]>> {
  const open = orders.filter((o) => o.status !== "pending_payment");
  const have = await readShipments(sb, open.map((o) => o.id));
  for (const o of open) {
    const rows = have.get(o.id);
    if (!rows || (rows.every(untouched) && !sameSplit(rows, splitOrder(o)))) have.set(o.id, await ensureShipments(sb, o));
  }
  return have;
}

/** After a parcel changed: the order is 'shipped' once every live parcel left (and keeps the first AWB for the old screens). */
export async function syncOrderFromShipments(sb: SupabaseClient, orderId: number): Promise<"shipped" | "partial" | "none"> {
  const rows = ((await readShipments(sb, [orderId])).get(orderId) ?? []).filter((s) => LIVE.includes(s.status));
  if (!rows.length) return "none";
  const out = rows.filter((s) => s.status !== "pending");
  const awb = rows.find((s) => s.tracking_number)?.tracking_number ?? null;
  if (out.length === rows.length) {
    await sb.from("orders").update({ status: "shipped", tracking_number: awb }).eq("id", orderId).eq("status", "confirmed");
    return "shipped";
  }
  if (awb) await sb.from("orders").update({ tracking_number: awb }).eq("id", orderId).eq("status", "confirmed").is("tracking_number", null);
  return out.length ? "partial" : "none";
}

/** The order of a tracking number (any of its parcels) + every parcel of it: the /track page shows them all. */
export async function shipmentsByAwb(sb: SupabaseClient, awb: string): Promise<{ orderId: number; shipments: ShipmentRow[] } | null> {
  const a = String(awb).replace(/\s+/g, "");
  if (!/^\d{6,20}$/.test(a)) return null;   // an Econt AWB is digits only (the value goes into a PostgREST filter)
  const { data } = await sb.from("order_shipments").select("order_id").or(`tracking_number.eq.${a},econt_shipment_number.eq.${a}`).limit(1);
  const orderId = (data?.[0] as { order_id?: number } | undefined)?.order_id;
  if (!orderId) return null;
  return { orderId, shipments: (await readShipments(sb, [orderId])).get(orderId) ?? [] };
}

export const PART_NAME: Record<ShipGroupKey, string> = { fulfillment: "Пратка 1", partner: "Пратка 2" };

/**
 * Put an order's lines back in stock EXACTLY once per parcel (cancel / return of the whole order). Each parcel not yet restocked
 * is claimed (restocked_at from NULL, one conditional UPDATE) and only ITS lines go back; a parcel that was already put back on its
 * own (cancelled / returned alone) is skipped, so nothing is counted twice. An order without parcels: its own lines, as before.
 * `restock` is the caller's restock_wallet_stock call (each place keeps its own logging / stock-page refresh).
 */
export async function restockOrderOnce(sb: SupabaseClient, orderId: number, orderItems: unknown, restock: (items: SplitLine[]) => Promise<unknown>): Promise<void> {
  let rows: ShipmentRow[] = [];
  try { rows = (await readShipments(sb, [orderId])).get(orderId) ?? []; } catch { rows = []; }
  if (!rows.length) { await restock((Array.isArray(orderItems) ? orderItems : []) as SplitLine[]); return; }
  for (const s of rows) {
    const { data } = await sb.from("order_shipments").update({ restocked_at: new Date().toISOString() }).eq("id", s.id).is("restocked_at", null).select("id, items");
    if (data?.length) await restock(((data[0] as { items?: unknown }).items ?? []) as SplitLine[]);
  }
}

/** ONE parcel back in stock (it alone was cancelled / came back), once: the claim on its restocked_at. */
export async function restockParcelOnce(sb: SupabaseClient, shipmentId: number, restock: (items: SplitLine[]) => Promise<unknown>): Promise<boolean> {
  const { data } = await sb.from("order_shipments").update({ restocked_at: new Date().toISOString() }).eq("id", shipmentId).is("restocked_at", null).select("id, items");
  if (!data?.length) return false;
  await restock(((data[0] as { items?: unknown }).items ?? []) as SplitLine[]);
  return true;
}
