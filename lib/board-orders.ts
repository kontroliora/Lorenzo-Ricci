// The orders board's data, shared by the page (app/lr-panel-v8m3q/orders/page.tsx) and the "load in full" action (light-actions.ts).
// Panel speed (owner 07.12.2026, "Ускори панела"): the page held 1000 full orders (6 MB) although ~700 are closed and weeks old.
// Such an order now goes to the browser LIGHT - only what the counters, the filters and the duplicate / risk logic read - and the
// board asks for the full order (parcels, history) when a tab or the search needs it. Server-only (database).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AdminOrder } from "./orders";
import { ensureShipmentsMany, shipmentsEnabled } from "./shipments";
import { hasCardMoney } from "./payments";

/** Parcels (order_shipments) on each order, as the cards read them. A missing table = the board works as before (no parcel box). */
export async function attachShipments(sb: SupabaseClient, orders: AdminOrder[]): Promise<void> {
  try {
    if (!(await shipmentsEnabled(sb))) return;
    const live = orders.filter((o) => !["pending_payment"].includes(String(o.status)));
    const ships = await ensureShipmentsMany(sb, live as never);
    for (const o of orders) {
      const rows = ships.get(o.id);
      if (rows?.length) o.shipments = rows.map((r) => ({
        id: r.id, ship_group: r.ship_group, items: r.items as never, cod_amount: r.cod_amount, shipping_amount: r.shipping_amount, goods_amount: r.goods_amount,
        mixed: r.mixed, status: r.status, return_kind: r.return_kind, tracking_number: r.tracking_number, econt_shipment_number: r.econt_shipment_number,
        econt_label_status: r.econt_label_status, econt_label_error: r.econt_label_error, econt_label_account: r.econt_label_account, paid: hasCardMoney(o),
        return_received_at: r.return_received_at ?? null, return_decision: r.return_decision ?? null,
      }));
    }
  } catch (e) { console.error("[orders] parcels unavailable:", e instanceof Error ? e.message : e); }
}

/**
 * An empty field (null / "" / [] / {}) is left out before the order goes to the browser: the board only reads them with ?? / ! /
 * truthiness (checked 07.12.2026: no "=== null" on an order field in the board code), so missing = empty there. fbclid is only
 * shown as "fbclid ✓" (its first characters on hover). Nothing changes in the database.
 */
export function slimOrder<T extends object>(o: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (v === null || v === undefined || v === "") continue;
    if (Array.isArray(v) && v.length === 0) continue;
    if (typeof v === "object" && !Array.isArray(v) && Object.keys(v as object).length === 0) continue;
    out[k] = k === "fbclid" && typeof v === "string" ? v.slice(0, 12) : v;
  }
  return out as T;
}

const CLOSED = new Set(["completed", "cancelled", "restocked", "returned"]);
export const LIGHT_AFTER_DAYS = 3;   // was 14 on the first try: only 236 of ~600 closed orders went light

/** Closed and older than LIGHT_AFTER_DAYS, no complaint, not a fake, nothing waiting at an office: nobody works on it any more. */
export function canBeLight(o: AdminOrder, nowMs: number): boolean {
  return CLOSED.has(String(o.status)) && Date.parse(String(o.created_at)) < nowMs - LIGHT_AFTER_DAYS * 86_400_000
    && !o.excluded_from_stock && !o.complaint_at && !(o.pickups?.length);
}

// What every counter / filter / chip of the board reads (status, payment, market, source, repeat orders, risk, partner mark, the
// search's name / phone / e-mail / number / tracking). Everything else (items, address, notes, parcels, history) comes in full.
const LIGHT_KEYS = [
  "id", "order_ref", "status", "created_at", "name", "phone", "email", "total", "payment_method", "payment_status", "stripe_payment_intent",
  "source_site", "is_international", "ship_country", "lang", "excluded_from_stock", "partner_mark", "tracking_number", "call_attempts",
  "duplicate_dismissed_at", "is_manual",
] as const;

export function lightOrder(o: AdminOrder): AdminOrder {
  const out: Record<string, unknown> = { light: true };
  for (const k of LIGHT_KEYS) {
    const v = (o as Record<string, unknown>)[k];
    if (v !== null && v !== undefined && v !== "") out[k] = v;
  }
  return out as AdminOrder;
}
