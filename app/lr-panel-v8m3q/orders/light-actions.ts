"use server";
// Panel speed (owner 07.12.2026): the board holds orders closed for 14+ days LIGHT (lib/board-orders.ts). When a tab or the search
// needs them, it asks for them here in full: the same reading, the same parcels, the same scope rules as the page (Коко / Деивид get
// only orders with a parcel of theirs, a mixed one cut to his parcel), plus their history. Read-only.
import { adminDb, getAdminSessionForRead as getAdminSession } from "@/lib/supabase/admin-db";
import { getOrders, getStatusLog, type AdminOrder, type StatusLogRow } from "@/lib/orders";
import { orderVisible, staffGroupOf } from "@/lib/staff-scope";
import { staffViewOfOrder } from "@/lib/staff-order-view";
import { attachShipments, slimOrder } from "@/lib/board-orders";

export async function loadFullOrders(ids: number[]): Promise<{ orders: AdminOrder[]; log: Record<number, StatusLogRow[]> }> {
  const s = await getAdminSession();
  if (!s) return { orders: [], log: {} };
  const wanted = [...new Set((Array.isArray(ids) ? ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 1000);
  if (!wanted.length) return { orders: [], log: {} };
  const staff = s.role === "fulfillment" ? staffGroupOf(s.shipGroup) : null;
  const read: AdminOrder[] = [];
  for (let i = 0; i < wanted.length; i += 300) read.push(...(await getOrders(300, wanted.slice(i, i + 300))));
  let orders = staff ? read.filter((o) => orderVisible(staff, o as never)) : read;
  await attachShipments(await adminDb(), orders);
  if (staff) orders = orders.map((o) => staffViewOfOrder(staff, o));
  const log = await getStatusLog(orders.map((o) => o.id), Object.fromEntries(orders.map((o) => [o.id, o.order_ref])));
  return { orders: orders.map(slimOrder), log };
}
