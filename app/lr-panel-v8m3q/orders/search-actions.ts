"use server";
// Search past the board's loaded orders (owner, 02.12.2026): the board holds the newest 1000 orders; a phone / name / order number of an
// OLDER order is looked up here, on the server, with the same rules: Коко / Деивид get only orders with a parcel of theirs, a mixed one
// cut to his parcel (lib/staff-order-view.ts). Read-only. Every status; unpaid card attempts and fake orders stay out, as on the board.
import { adminDb, getAdminSessionForRead as getAdminSession } from "@/lib/supabase/admin-db";
import { orderVisible, staffGroupOf } from "@/lib/staff-scope";
import { staffViewOfOrder } from "@/lib/staff-order-view";
import { orderMatches, phoneCore, otherAlphabet, searchKind } from "@/lib/order-search";
import { isUnpaidCardAttempt } from "@/lib/order-status";
import { isRoOrder } from "@/lib/market";
import type { AdminOrder } from "@/lib/orders";

export async function searchOlderOrders(rawQuery: string, before: string): Promise<AdminOrder[]> {
  const s = await getAdminSession();
  if (!s) return [];
  const q = String(rawQuery ?? "").trim().slice(0, 60);
  const at = Date.parse(String(before ?? ""));
  if (q.length < 3 || !Number.isFinite(at)) return [];
  // PostgREST filter text: letters, digits, space, @ . - + only (nothing that could break out of the or=(...) list)
  const safe = q.replace(/[^\p{L}\p{N} @.+-]/gu, "").trim();
  const core = phoneCore(q);
  const conds: string[] = [];
  if (safe.length >= 3) conds.push(`name.ilike.*${safe}*`, `email.ilike.*${safe}*`, `order_ref.ilike.*${safe}*`, `tracking_number.ilike.*${safe}*`);
  // a name typed in the other alphabet ("Васил" -> Vasil, "Vasil" -> Васил); orderMatches() below has the final, spelling-tolerant say
  // Each WORD on its own, й/и/y/i/j as one letter (owner 08.12.2026: "николай денисов" did not find "Nikolai Denisov" - the whole
  // phrase became "nikolay denisov"). Any word may bring the order in; orderMatches() then checks the whole query.
  if (searchKind(q) === "text") {
    const loose = (w: string) => w.replace(/[^\p{L}\p{N}]/gu, "").replace(/[йиyij]/gi, "_");
    const words = new Set<string>();
    for (const w of q.toLowerCase().split(/\s+/)) for (const f of [w, otherAlphabet(w)]) { const l = loose(f); if (l.replace(/_/g, "").length >= 3) words.add(l); }
    for (const w of words) conds.push(`name.ilike.*${w}*`, `city.ilike.*${w}*`);
  }
  const ref = safe.replace(/[^A-Za-z0-9]/g, "");
  if (ref.length >= 5) conds.push(`order_ref.ilike.*${ref.slice(-8)}*`);   // "lr 8pvnbjx5" / "8PVNBJX5"
  if (core.length >= 6) {
    // the phone is stored as typed ("0888806571", "+359888806571", "0888 806 571"): match the last 6 digits, then the exact rule below
    conds.push(`phone.ilike.*${core.slice(-6)}*`, `phone.ilike.*${core.slice(-6, -3)} ${core.slice(-3)}*`, `phone.ilike.*${core.slice(-6, -4)} ${core.slice(-4)}*`);
  }
  if (!conds.length) return [];
  const { data, error } = await (await adminDb()).from("orders").select("*").lt("created_at", new Date(at).toISOString())
    .or(conds.join(",")).order("created_at", { ascending: false }).limit(500);
  if (error) { console.error("[orders] older search:", error.message); return []; }
  const staff = s.role === "fulfillment" ? staffGroupOf(s.shipGroup) : null;
  return ((data ?? []) as AdminOrder[])
    .filter((o) => !o.excluded_from_stock && !isUnpaidCardAttempt(o) && (!o.is_international || isRoOrder(o)))
    .filter((o) => !staff || orderVisible(staff, o as never))
    .map((o) => (staff ? staffViewOfOrder(staff, o) : o))
    .filter((o) => orderMatches(o, q))
    .slice(0, 50);
}
