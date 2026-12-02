"use server";
// "За пращане днес" for the admin side. The group comes from the SESSION, never from the browser: Коко (ship_group 'koko') always
// gets 'main' (Княжево), Деивид ('womens_jewelry') always 'womens_jewelry' (Ракитово). Only the owner may look at another group.
import { adminDb, getAdminSession } from "@/lib/supabase/admin-db";
import { whoName } from "@/lib/admin-names";
import { senderGroupOfStaff, staffGroupOf } from "@/lib/staff-scope";
import {
  listShipToday, shipCreate, shipSetOffice, shipManualWaybill, shipPrintLink, shipPrintOneLink, shipMarkPrinted, shipOffices, shipHandOver, shipSender, shipSaveSender,
  type ShipActor, type ShipGroup,
} from "@/lib/ship-today";
import { callCartFor, callCartsFor } from "@/lib/call-carts-server";
import { CART_OUTCOMES } from "@/lib/cart-calls";
import type { CallCartView } from "@/lib/call-carts";
import type { CartCallState } from "@/lib/abandoned-carts";

async function scope(asked?: ShipGroup): Promise<{ group: ShipGroup; who: ShipActor } | null> {
  const s = await getAdminSession();
  if (!s) return null;
  // Коко / Деивид: ALWAYS his own group from the session (admin_users.ship_group); only the owner may switch, to look
  const group: ShipGroup = s.role === "owner" ? (asked === "womens_jewelry" ? "womens_jewelry" : "main")
    : s.role === "fulfillment" ? senderGroupOfStaff(staffGroupOf(s.shipGroup)) : "main";
  return { group, who: { uid: s.userId, email: s.email ?? "", name: whoName(s.email) } };
}
const NO = { ok: false, message: "Нямате достъп. Влезте отново." };

export async function adminShipList(asked?: ShipGroup) {
  const sc = await scope(asked);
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
export async function adminShipOffices(city: string | null) {
  if (!(await getAdminSession())) return [];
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

// ── "ИЗОСТАВЕНИ КОЛИЧКИ" at the bottom (owner, 02.12.2026): Коко's carts (watches / leather / old jewellery); the owner can look at
// Деивид's through the switch. The caller's e-mail goes into the call log.
export async function adminCallCarts(asked?: ShipGroup): Promise<CallCartView[]> {
  const sc = await scope(asked);
  if (!sc) throw new Error("Нямате достъп.");
  return callCartsFor(sc.group);
}
export async function adminCallCart(asked: ShipGroup | undefined, id: string, outcome: CartCallState) {
  const sc = await scope(asked); if (!sc) return NO;
  if (!CART_OUTCOMES.includes(outcome)) return { ok: false, message: "Невалидно действие." };
  return callCartFor(sc.group, id, outcome, sc.who.email || sc.who.name);
}
