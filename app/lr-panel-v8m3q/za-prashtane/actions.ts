"use server";
// "За пращане днес" for the admin side. The group comes from the SESSION, never from the browser: Коко (ship_group 'koko') always
// gets 'main' (Княжево), Деивид ('womens_jewelry') always 'womens_jewelry' (Ракитово). Only the owner may look at another group.
import { adminDb, getAdminSession, getAdminSessionForRead } from "@/lib/supabase/admin-db";
import { whoName } from "@/lib/admin-names";
import { senderGroupOfStaff, staffGroupOf } from "@/lib/staff-scope";
import {
  shipAnnul, shipCancelTarget, logShipCancel, listShipToday, shipCreate, shipSetOffice, shipManualWaybill, shipPrintLink, shipPrintOneLink, shipMarkPrinted, shipOffices, shipHandOver, shipSender, shipSaveSender,
  type ShipActor, type ShipGroup,
} from "@/lib/ship-today";
import { callCartFor, callCartsFor } from "@/lib/call-carts-server";
import { cancelOrder } from "../orders/actions";
import { CART_OUTCOMES } from "@/lib/cart-calls";
import type { CallCartView } from "@/lib/call-carts";
import type { CartCallState } from "@/lib/abandoned-carts";

async function scope(asked?: ShipGroup, read = false): Promise<{ group: ShipGroup; who: ShipActor } | null> {
  const s = await (read ? getAdminSessionForRead() : getAdminSession());
  if (!s) return null;
  // Коко / Деивид: ALWAYS his own group from the session (admin_users.ship_group); only the owner may switch, to look
  const group: ShipGroup = s.role === "owner" ? (asked === "womens_jewelry" ? "womens_jewelry" : "main")
    : s.role === "fulfillment" ? senderGroupOfStaff(staffGroupOf(s.shipGroup)) : "main";
  return { group, who: { uid: s.userId, email: s.email ?? "", name: whoName(s.email) } };
}
const NO = { ok: false, message: "Нямате достъп. Влезте отново." };

export async function adminShipList(asked?: ShipGroup) {
  const sc = await scope(asked, true);
  if (!sc) throw new Error("Нямате достъп.");
  const sb = await adminDb();
  return { rows: await listShipToday(sb, sc.group), sender: await shipSender(sb, sc.group) };
}
export async function adminShipCreate(asked: ShipGroup | undefined, id: number, retry: boolean, clientBuild?: string) {
  const sc = await scope(asked); if (!sc) return NO;
  return shipCreate(await adminDb(), sc.group, id, sc.who, retry, clientBuild);
}
export async function adminShipSetOffice(asked: ShipGroup | undefined, id: number, code: string) {
  const sc = await scope(asked); if (!sc) return NO;
  return shipSetOffice(await adminDb(), sc.group, id, code, sc.who);
}
export async function adminShipManual(asked: ShipGroup | undefined, id: number, number: string, confirmed: boolean) {
  const sc = await scope(asked); if (!sc) return NO;
  return shipManualWaybill(await adminDb(), sc.group, id, number, confirmed, sc.who);
}
export async function adminShipAnnul(asked: ShipGroup | undefined, id: number) {
  const sc = await scope(asked); if (!sc) return NO;
  return shipAnnul(await adminDb(), sc.group, id, sc.who);
}
export async function adminShipOffices(city: string | null) {
  if (!(await getAdminSessionForRead())) return [];
  return shipOffices(city);
}
export async function adminShipPrint(asked?: ShipGroup) {
  const sc = await scope(asked); if (!sc) return { ...NO, ids: [] as number[] };
  return shipPrintLink(await adminDb(), sc.group);
}
export async function adminShipPrintOne(asked: ShipGroup | undefined, id: number) {
  const sc = await scope(asked); if (!sc) return { ...NO, ids: [] as number[] };
  return shipPrintOneLink(await adminDb(), sc.group, id);
}
export async function adminShipMarkPrinted(asked: ShipGroup | undefined, ids: number[]) {
  const sc = await scope(asked); if (!sc) return NO;
  return shipMarkPrinted(await adminDb(), sc.group, ids, sc.who);
}
export async function adminShipHandOver(asked: ShipGroup | undefined, ids: number[]) {
  const sc = await scope(asked); if (!sc) return { ...NO, done: 0 };
  return shipHandOver(await adminDb(), sc.group, ids, sc.who);
}
export async function adminShipSaveSender(asked: ShipGroup | undefined, name: string, phone: string) {
  const sc = await scope(asked); if (!sc) return NO;
  return shipSaveSender(await adminDb(), sc.group, name, phone, sc.who);
}

// ── "✕ Откажи поръчката" (owner, 04.12.2026): a confirmed order the customer cancels after all. Деивид and the owner; Коко
// only for his own order that has no waybill (owner 22.12.2026, lib/cancel-no-label.ts). The same cancel as the order card (cancelOrder: stock back, parcels cancelled, label annulled in Econt,
// history with who); a card-paid order is refused here (its cancel refunds in Stripe: the owner, from the order card).
const CANCEL_CATEGORIES = new Set(["refused", "unreachable", "wrong_number", "other"]);
export async function adminShipCancel(asked: ShipGroup | undefined, id: number, category: string, reason: string) {
  const s = await getAdminSession();
  if (!s) return NO;
  if (s.role !== "owner" && s.role !== "fulfillment") return { ok: false, message: "Отказ на поръчка: само Коко, Деивид или Давид." };
  const koko = s.role === "fulfillment" && staffGroupOf(s.shipGroup) === "koko";
  if (!CANCEL_CATEGORIES.has(category)) return { ok: false, message: "Избери причина за отказа." };
  const sc = await scope(asked); if (!sc) return NO;
  const sb = await adminDb();
  const t = await shipCancelTarget(sb, sc.group, id, koko);
  if (!t.ok) return t;
  // Econt does not take the address: that is the reason, not a refusal of the customer (no "отказал" in the customer's history)
  const msg = await cancelOrder(t.orderId, t.reason ? "other" : category, t.reason ?? String(reason ?? "").trim().slice(0, 200));
  const { data } = await sb.from("orders").select("status").eq("id", t.orderId).maybeSingle();
  if ((data as { status?: string } | null)?.status !== "cancelled") return { ok: false, message: msg || "Отказът не се записа. Опитай пак." };
  if (t.reason) await logShipCancel(sb, t.orderId, t.reason, sc.who);
  return { ok: true, message: `Поръчка ${t.ref} е отказана.${msg ? ` ${msg}` : ""}` };
}

// ── "ИЗОСТАВЕНИ КОЛИЧКИ" at the bottom (owner, 02.12.2026): Коко's carts (watches / leather / old jewellery); the owner can look at
// Деивид's through the switch. The caller's e-mail goes into the call log.
export async function adminCallCarts(asked?: ShipGroup): Promise<CallCartView[]> {
  const sc = await scope(asked, true);
  if (!sc) throw new Error("Нямате достъп.");
  return callCartsFor(sc.group);
}
export async function adminCallCart(asked: ShipGroup | undefined, id: string, outcome: CartCallState) {
  const sc = await scope(asked); if (!sc) return NO;
  if (!CART_OUTCOMES.includes(outcome)) return { ok: false, message: "Невалидно действие." };
  return callCartFor(sc.group, id, outcome, sc.who.email || sc.who.name);
}
