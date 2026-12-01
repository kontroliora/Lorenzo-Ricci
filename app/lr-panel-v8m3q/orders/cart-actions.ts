"use server";

import { revalidatePath } from "next/cache";
import { adminDb, getAdminSession, type AdminSession } from "@/lib/supabase/admin-db";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { cartInScope, staffGroupOf } from "@/lib/staff-scope";

/** Коко / Деивид: only a cart of his group (lib/staff-scope.ts; Деивид = new-collection carts, as in his old /partner Колички). */
async function cartBlocked(admin: AdminSession, id: string): Promise<string | null> {
  if (admin.role !== "fulfillment") return null;
  const { data } = await supabaseAdmin().from("cart_sessions").select("items").eq("id", id).maybeSingle();
  const items = Array.isArray((data as { items?: unknown } | null)?.items) ? ((data as { items: { slug?: string }[] }).items) : null;
  return items && cartInScope(staffGroupOf(admin.shipGroup), items) ? null : "Количката не е намерена.";
}
import { recordCartCall, saveCartNote } from "@/lib/cart-calls";
import type { CartCallState } from "@/lib/abandoned-carts";

const ORDERS_PATH = "/lr-panel-v8m3q/orders";

// The staff's result of phoning a saved cart (panel "Изоставени колички"):
//   will_order -> "Звъннах - ще поръча": stays in the list, marked;
//   declined   -> "Звъннах - не иска": the cart disappears for good;
//   no_answer  -> "Не вдига": counted atomically (a double click cannot count twice); the 2nd one makes the cart disappear.
// Returns an error text for the screen, null on success. Only a logged-in panel user may call it.
export async function markCartCall(id: string, outcome: CartCallState): Promise<string | null> {
  try {
    const admin = await getAdminSession();
    if (!admin) return "Нямаш достъп. Влез отново в панела.";
    { const b = await cartBlocked(admin, id); if (b) return b; }
    const err = await recordCartCall(id, outcome, admin.email ?? "админ", await adminDb());
    if (!err) revalidatePath(ORDERS_PATH);
    return err;
  } catch (e) {
    console.error("[carts] call exception:", e);
    return e instanceof Error ? e.message : "Грешка при запис на обаждането.";
  }
}

/** A note on a cart (shared with the partner's /partner -> Колички). */
export async function setCartNote(id: string, note: string): Promise<string | null> {
  const admin = await getAdminSession();
  if (!admin) return "Нямаш достъп. Влез отново в панела.";
  { const b = await cartBlocked(admin, id); if (b) return b; }
  const err = await saveCartNote(id, note, admin.email ?? "админ");
  if (!err) revalidatePath(ORDERS_PATH);
  return err;
}
