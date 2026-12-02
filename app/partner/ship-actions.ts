"use server";
// "За пращане днес" for the partner (Деивид): ALWAYS the group 'womens_jewelry' - fixed here, never taken from the browser.
// He has no Supabase account: the service role reads, AFTER the partner cookie check, and his e-mail names him in every log row.
import { cookies } from "next/headers";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { PARTNER_COOKIE, partnerFromCookie } from "@/lib/partner/access";
import { PARTNER_NAME } from "@/lib/admin-names";
import {
  listShipToday, shipCreate, shipSetOffice, shipManualWaybill, shipOffices, shipPrint, shipHandOver, shipSender, shipSaveSender, type ShipActor, type ShipGroup,
} from "@/lib/ship-today";
import { callCartFor, callCartsFor } from "@/lib/call-carts-server";
import { CART_OUTCOMES } from "@/lib/cart-calls";
import { PARTNER_BY } from "@/lib/partner/carts";
import type { CallCartView } from "@/lib/call-carts";
import type { CartCallState } from "@/lib/abandoned-carts";

const GROUP: ShipGroup = "womens_jewelry";
async function who(): Promise<ShipActor | null> {
  const p = await partnerFromCookie((await cookies()).get(PARTNER_COOKIE)?.value);
  return p ? { uid: null, email: p.email, name: `${p.name || PARTNER_NAME} (партньор)` } : null;
}
const NO = { ok: false, message: "Нямате достъп. Влезте отново." };

export async function partnerShipList() {
  if (!(await who())) throw new Error("Нямате достъп.");
  const sb = supabaseAdmin();
  return { rows: await listShipToday(sb, GROUP), sender: await shipSender(sb, GROUP) };
}
export async function partnerShipCreate(id: number, retry: boolean, clientBuild?: string) {
  const w = await who(); if (!w) return NO;
  return shipCreate(supabaseAdmin(), GROUP, id, w, retry, clientBuild);
}
export async function partnerShipSetOffice(id: number, code: string) {
  const w = await who(); if (!w) return NO;
  return shipSetOffice(supabaseAdmin(), GROUP, id, code, w);
}
export async function partnerShipManual(id: number, number: string, confirmed: boolean) {
  const w = await who(); if (!w) return NO;
  return shipManualWaybill(supabaseAdmin(), GROUP, id, number, confirmed, w);
}
export async function partnerShipOffices(city: string | null) {
  if (!(await who())) return [];
  return shipOffices(city);
}
export async function partnerShipPrint() {
  const w = await who(); if (!w) return { ...NO, links: [] };
  return shipPrint(supabaseAdmin(), GROUP, w);
}
export async function partnerShipHandOver(ids: number[]) {
  const w = await who(); if (!w) return { ...NO, done: 0 };
  return shipHandOver(supabaseAdmin(), GROUP, ids, w);
}
export async function partnerShipSaveSender(name: string, phone: string) {
  const w = await who(); if (!w) return NO;
  return shipSaveSender(supabaseAdmin(), GROUP, name, phone, w);
}

// ── "ИЗОСТАВЕНИ КОЛИЧКИ" at the bottom of /partner (owner, 02.12.2026): only carts with a women's-collection piece. Written as
// 'партньор' (PARTNER_BY), like /partner/kolichki, so both screens show it as his.
export async function partnerCallCarts(): Promise<CallCartView[]> {
  if (!(await who())) throw new Error("Нямате достъп.");
  return callCartsFor(GROUP);
}
export async function partnerCallCart(id: string, outcome: CartCallState) {
  if (!(await who())) return NO;
  if (!CART_OUTCOMES.includes(outcome)) return { ok: false, message: "Невалидно действие." };
  return callCartFor(GROUP, id, outcome, PARTNER_BY);
}
