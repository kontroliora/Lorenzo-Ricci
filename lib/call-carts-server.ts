import type { SupabaseClient } from "@supabase/supabase-js";
import { getAbandonedCarts } from "./abandoned-carts-server";
import { cartSection, type AbandonedCart, type CartCallState } from "./abandoned-carts";
import { recordCartCall } from "./cart-calls";
import { cartInScope } from "./staff-scope";
import { telOf, type CallCartView } from "./call-carts";
import { PARTNER_NAME, whoName } from "./admin-names";

const PARTNER_BY = "партньор";   // lib/partner/carts.ts

// Server only. Whose carts = the rule of the orders board (lib/staff-scope.ts cartInScope, owner 02.12.2026): only pieces of the new
// women's collection -> Деивид ("womens_jewelry"); anything else, MIXED carts included -> Коко ("main"). The group always comes from
// the session / partner cookie of the caller, never from the browser.
export type CallGroup = "main" | "womens_jewelry";

export const cartInGroup = (c: Pick<AbandonedCart, "items">, g: CallGroup) => cartInScope(g === "main" ? "koko" : "womens_jewelry", c.items);

const view = (c: AbandonedCart): CallCartView => ({
  id: c.id, name: c.name, phone: c.phone, tel: telOf(c.phone),
  items: c.items.map((i) => ({ name: i.name, qty: i.quantity, price: i.price })),
  subtotal: c.subtotal, leftAt: c.updatedAt, state: c.callState, attempts: c.callAttempts, lastCallAt: c.lastCallAt,
  callBy: c.callBy ? (c.callBy === PARTNER_BY ? PARTNER_NAME : whoName(c.callBy)) : null,
});

/** The group's carts to phone, newest first (left at least an hour ago: the customer may still be in the checkout before that). */
export async function callCartsFor(group: CallGroup, nowMs = Date.now()): Promise<CallCartView[]> {
  const carts = await getAbandonedCarts(nowMs);
  return carts.filter((c) => cartSection(c.updatedAt, nowMs) !== "wait" && cartInGroup(c, group)).map(view);
}

/** One call result on a cart of the group's list; a cart that is not on it (gone, the other person's) is refused. */
export async function callCartFor(group: CallGroup, id: string, outcome: CartCallState, by: string, logDb?: SupabaseClient): Promise<{ ok: boolean; message: string }> {
  const mine = (await callCartsFor(group)).some((c) => c.id === id);
  if (!mine) return { ok: false, message: "Количката вече не е в списъка." };
  const err = await recordCartCall(id, outcome, by, logDb);
  return err ? { ok: false, message: err } : { ok: true, message: "" };
}
