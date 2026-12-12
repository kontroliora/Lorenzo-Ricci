import type { SupabaseClient } from "@supabase/supabase-js";

// The stock history (owner, 12.12.2026; supabase/inventory_movements.sql). EVERY change of wallet_inventory.stock goes through the two
// atomic database functions below, and each of them writes one inventory_movements row per product IN THE SAME TRANSACTION
// (product, delta, stock before / after, reason, order, who). A change made any other way (the SQL editor, an old build) is still
// written by a trigger, as "direct". This file is the one door the server code uses, so every caller says WHY and WHO.
//
// Before the SQL has run the database only knows the old one-argument functions: then the call is repeated without the extra
// arguments, so a deploy that lands before the SQL never breaks checkout (the history simply starts once the SQL runs).

/** Why the stock moved - the "Причина" column of Инвентар → История. */
export type StockReason =
  | "order"            // site order (BG / RO), reserved at checkout
  | "order_failed"     // the order could not be saved / a duplicate submit / promo already used: the reservation is given back
  | "cancel"           // Отказва (panel), a parcel cancelled, a Stripe refund before shipping
  | "card_expired"     // card payment not completed: the pending order is cancelled, units back
  | "card_late"        // the customer paid after the expiry: units taken again
  | "manual_order"     // order created by hand in the panel
  | "manual_order_failed"
  | "return_shelf"     // returned parcel checked: "На рафта" - units back
  | "return_scrap"     // returned parcel checked: "Брак" - nothing back (written with delta 0)
  | "complaint"        // рекламация: the goods are back in hand
  | "count";           // Инвентар: what was counted on the shelf

export const STOCK_REASON_LABEL: Record<string, string> = {
  order: "Поръчка", order_failed: "Поръчката не се записа", cancel: "Отказ", card_expired: "Изтекло плащане с карта",
  card_late: "Късно плащане с карта", manual_order: "Ръчна поръчка", manual_order_failed: "Ръчна поръчка не се записа",
  return_shelf: "Върната - на рафта", return_scrap: "Върната - брак", complaint: "Рекламация", count: "Преброяване",
  direct: "Пряка промяна в базата", restock: "Връщане (без причина)",
};

export interface StockCtx {
  reason: StockReason;
  /** order_ref (LR-…), when there is an order */
  ref?: string | null;
  /** who: the admin's e-mail, or a word ("система", "клиент") */
  actor?: string | null;
  note?: string | null;
}

export type StockLine = { slug: string; qty: number };

type LineLike = { slug?: unknown; quantity?: unknown; qty?: unknown; stock_reserved?: unknown; stock_reserved_qty?: unknown };

/** How many units of this order line actually came out of the stock. A hand-made order may carry a line that was at 0
 *  (owner 09.12.2026): it is saved with stock_reserved = false (or stock_reserved_qty when only part of it was there), and a
 *  cancel / return must give back only what was really taken (owner 12.12.2026: no phantom +1). Older lines carry no flag: all. */
export function reservedQtyOf(line: LineLike): number {
  const qty = Math.max(1, Number(line.quantity ?? line.qty ?? 1) || 1);
  if (line.stock_reserved_qty !== undefined && line.stock_reserved_qty !== null) return Math.max(0, Math.min(qty, Number(line.stock_reserved_qty) || 0));
  if (line.stock_reserved === false) return 0;
  return qty;
}

/** The units an order (or a parcel) holds, merged per product: only what was really reserved. */
export function heldLines(items: unknown): StockLine[] {
  const by = new Map<string, number>();
  for (const it of (Array.isArray(items) ? items : []) as LineLike[]) {
    const slug = String(it?.slug ?? "");
    if (!slug) continue;
    const q = reservedQtyOf(it);
    if (q > 0) by.set(slug, (by.get(slug) ?? 0) + q);
  }
  return [...by].map(([slug, qty]) => ({ slug, qty }));
}

const isOldSignature = (msg: string): boolean => /could not find the function|function .* does not exist|PGRST202|no function matches/i.test(msg);

const args = (items: StockLine[], ctx: StockCtx) => ({
  p_items: items, p_reason: ctx.reason, p_order_ref: ctx.ref ?? null, p_actor: ctx.actor ?? null, p_note: ctx.note ?? null,
});

export type ReserveResult = { ok: true } | { ok: false; shortfall: { slug: string; available: number; requested: number }[] };

/** Take units, all-or-nothing under a row lock (supabase reserve_wallet_stock). Throws on a database error. */
export async function reserveStock(sb: SupabaseClient, items: StockLine[], ctx: StockCtx): Promise<ReserveResult> {
  if (!items.length) return { ok: true };
  let { data, error } = await sb.rpc("reserve_wallet_stock", args(items, ctx));
  if (error && isOldSignature(error.message)) ({ data, error } = await sb.rpc("reserve_wallet_stock", { p_items: items }));
  if (error) throw new Error(error.message);
  const res = (data ?? {}) as { ok?: boolean; shortfall?: { slug: string; available: number; requested: number }[] };
  return res.ok === false ? { ok: false, shortfall: res.shortfall ?? [] } : { ok: true };
}

/** Give units back (supabase restock_wallet_stock). Returns the error message, or null. */
export async function restockStock(sb: SupabaseClient, items: StockLine[], ctx: StockCtx): Promise<string | null> {
  if (!items.length) return null;
  let { error } = await sb.rpc("restock_wallet_stock", args(items, ctx));
  if (error && isOldSignature(error.message)) ({ error } = await sb.rpc("restock_wallet_stock", { p_items: items }));
  return error ? error.message : null;
}

/** A row in the history WITHOUT a stock change (e.g. "Брак": the returned piece is not put back). */
export async function noteStock(sb: SupabaseClient, items: StockLine[], ctx: StockCtx): Promise<void> {
  if (!items.length) return;
  const { error } = await sb.rpc("inventory_note", args(items, ctx));
  if (error) console.error("[stock-ledger] note failed:", error.message);
}
