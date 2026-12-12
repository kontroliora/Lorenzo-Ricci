import type { SupabaseClient } from "@supabase/supabase-js";
import { heldLines } from "./stock-ledger";

// Инвентар (owner 12.12.2026): the owner types what is ON THE SHELF; the database (inventory_set_count, supabase/inventory_movements.sql)
// turns it into the free-to-sell number: counted − units held by open orders that have not left yet. This file reads the same
// numbers for the screen: what is held (the same rule as the SQL inventory_reserved), the last counts, Деивид's counting sheets
// and the history.

/** Orders that hold units still on the shelf: not shipped yet. */
export const OPEN_HOLD_STATUSES = ["new", "confirmed", "pending_payment"] as const;

/** Units per product held by open orders whose goods are still on the shelf - the "Запазено" column. Mirrors inventory_reserved():
 *  an order split in parcels counts only its parcels still waiting; a hand-made line taken at 0 counts only what it took. */
export async function getShelfReservedMap(sb: SupabaseClient): Promise<Record<string, number>> {
  let rows: { id: number; items: unknown }[] = [];
  {
    const r = await sb.from("orders").select("id, items").in("status", OPEN_HOLD_STATUSES as unknown as string[]);
    if (r.error) {   // before stripe_payments.sql the enum has no pending_payment
      const r2 = await sb.from("orders").select("id, items").in("status", ["new", "confirmed"]);
      rows = (r2.data ?? []) as typeof rows;
    } else rows = (r.data ?? []) as typeof rows;
  }
  const map: Record<string, number> = {};
  if (!rows.length) return map;
  const parcels = new Map<number, { status: string; items: unknown }[]>();
  for (let i = 0; i < rows.length; i += 200) {
    const { data } = await sb.from("order_shipments").select("order_id, status, items").in("order_id", rows.slice(i, i + 200).map((o) => o.id));
    for (const p of (data ?? []) as { order_id: number; status: string; items: unknown }[]) parcels.set(p.order_id, [...(parcels.get(p.order_id) ?? []), p]);
  }
  const add = (items: unknown) => { for (const l of heldLines(items)) map[l.slug] = (map[l.slug] ?? 0) + l.qty; };
  for (const o of rows) {
    const ps = parcels.get(o.id);
    if (ps?.length) { for (const p of ps) if (p.status === "pending") add(p.items); }
    else add(o.items);
  }
  return map;
}

export type CountDraft = { id: number; slug: string; counted: number; counted_by: string | null; created_at: string };

/** Деивид's latest not-yet-applied count per product (his counting sheet). Empty before the SQL has run. */
export async function getOpenCountDrafts(sb: SupabaseClient): Promise<Record<string, CountDraft>> {
  const { data, error } = await sb.from("inventory_count_drafts").select("id, slug, counted, counted_by, created_at")
    .is("applied_at", null).order("created_at", { ascending: false }).limit(500);
  if (error) return {};
  const out: Record<string, CountDraft> = {};
  for (const d of (data ?? []) as CountDraft[]) if (!out[d.slug]) out[d.slug] = d;
  return out;
}

export type Movement = {
  id: number; created_at: string; slug: string; delta: number; stock_before: number | null; stock_after: number | null;
  reason: string; order_ref: string | null; actor: string | null; counted: number | null; reserved: number | null; note: string | null;
};

/** The history, newest first. `ready` false = supabase/inventory_movements.sql has not run yet. */
export async function getMovements(sb: SupabaseClient, opts: { slug?: string | null; limit?: number } = {}): Promise<{ ready: boolean; rows: Movement[] }> {
  let q = sb.from("inventory_movements").select("*").order("created_at", { ascending: false }).order("id", { ascending: false }).limit(opts.limit ?? 500);
  if (opts.slug) q = q.eq("slug", opts.slug);
  const { data, error } = await q;
  if (error) return { ready: false, rows: [] };
  return { ready: true, rows: (data ?? []) as Movement[] };
}

export type CountResult = { slug: string; counted: number; reserved: number; before: number; after: number; short: number };

/** Write a count (atomic, in the database). Throws with a readable message. */
export async function setCount(sb: SupabaseClient, slug: string, counted: number, actor: string, note?: string | null): Promise<CountResult> {
  const { data, error } = await sb.rpc("inventory_set_count", { p_slug: slug, p_counted: counted, p_actor: actor, p_note: note ?? null });
  if (error) {
    if (/could not find the function|PGRST202|does not exist/i.test(error.message)) throw new Error("Преброяването още не е включено в базата: пусни supabase/inventory_movements.sql в Supabase → SQL Editor.");
    throw new Error(error.message);
  }
  return data as CountResult;
}
