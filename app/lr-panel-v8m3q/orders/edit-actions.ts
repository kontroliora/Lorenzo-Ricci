"use server";

// "✎ Редактирай данни" (owner, 02.12.2026): the customer's name, phone, e-mail, Econt office / address and note of an order.
// NEVER its lines, amounts or payment. The rules (pure) are in lib/order-edit.ts; this is the order of the steps:
//   1. who may: the owner / employee every order; Коко / Деивид the orders they ACT on (lib/staff-scope.ts orderInScope: a mixed
//      order is Деивид's, Коко sees it read-only);
//   2. the parcels' waybills: accepted by Econt (or gone) -> refused; being created -> "try in a minute"; not accepted -> after the
//      person's "yes" each one is annulled, the data is saved, and a NEW waybill is made with it (createShipmentLabel: the right cash
//      on delivery and payer, a mixed order priced again); the new label is unprinted, so it is in "Принтирай";
//   3. one history row per changed field, "старо → ново", with who. No e-mail to the customer.
// If annulling fails half-way (Econt took it in the meantime), the data is NOT saved and the annulled waybill is made again as it was.

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminDb, getAdminSession } from "@/lib/supabase/admin-db";
import { orderInScope, orderVisible, staffGroupOf } from "@/lib/staff-scope";
import { isRoOrder } from "@/lib/market";
import { getOfficeList } from "@/lib/econt-offices";
import { officeLabel } from "@/lib/econt-label";
import { isOfficeDelivery } from "@/lib/econt-shipping-core";
import { cancelShipmentLabel, createShipmentLabel, labelMode, shipmentAcceptedByEcont } from "@/lib/econt-shipping";
import { readShipments, shipmentsEnabled, type ShipmentRow } from "@/lib/shipments";
import { staleBuildBlock } from "@/lib/latest-build";
import { lockCheck, CHANGED_JUST_NOW } from "@/lib/order-conflict";
import {
  cleanEdit, editPatch, historyRow, parcelEditPlan, IN_ECONT_MESSAGE, ORDER_GONE, RELABEL_WARNING,
  type EditInput, type EditableOrder, type FieldChange,
} from "@/lib/order-edit";

const ORDERS_PATH = "/lr-panel-v8m3q/orders";

export type EditResult = { ok: boolean; message: string; confirm?: string };

type OrderRow = EditableOrder & {
  id: number; order_ref: string | null; status: string; items: unknown; source_site: string | null; ship_country: string | null;
  is_international: boolean | null; tracking_number: string | null; econt_shipment_number?: string | null; econt_label_status?: string | null; updated_at?: string | null;
};

const who = (p: ShipmentRow, mixed: boolean) => (mixed ? (p.ship_group === "partner" ? " (пратка Деивид)" : " (пратка Коко)") : "");

export async function editOrderData(id: number, input: EditInput, opts: { expected?: string | null; relabelOk?: boolean; clientBuild?: string } = {}): Promise<EditResult> {
  const me = await getAdminSession();
  if (!me) return { ok: false, message: "Нямате достъп (влезте отново в панела)." };
  const sb = await adminDb();
  const { data, error } = await sb.from("orders").select("*").eq("id", id).maybeSingle();
  if (error || !data) return { ok: false, message: "Поръчката не е намерена." };
  const order = data as OrderRow;

  if (me.role === "fulfillment") {
    const g = staffGroupOf(me.shipGroup);
    if (!orderInScope(g, order as never)) {
      return { ok: false, message: orderVisible(g, order as never) ? "Смесена поръчка: данните ги редактира Деивид (той звъни на клиента)." : "Поръчката не е намерена." };
    }
  }
  if (isRoOrder(order) || order.is_international) return { ok: false, message: "Редакцията е само за поръчки в България (Еконт)." };

  const clean = cleanEdit(input);
  if ("error" in clean) return { ok: false, message: clean.error };
  const chronobg = order.source_site === "chronobg";
  if (chronobg && clean.delivery?.kind === "address") return { ok: false, message: "CHRONOBG поръчките се доставят само до офис на Еконт." };

  let office: { code: string; label: string; city: string | null } | null = null;
  if (clean.delivery?.kind === "office") {
    const list = await getOfficeList();
    if (!list) return { ok: false, message: "Списъкът с офиси на Еконт не се зарежда. Опитай пак след минута." };
    const code = clean.delivery.code;
    const o = list.offices.find((x) => x.c === code);
    if (!o) return { ok: false, message: "Няма такъв офис в списъка на Еконт." };
    office = { code: o.c, label: officeLabel(o), city: list.cities.find((c) => c.i === o.i)?.n ?? null };
  }

  const { patch, changes } = editPatch(order, clean, isOfficeDelivery(order), office, { chronobg });
  if (!changes.length) return { ok: true, message: "Няма промени." };

  const lock = await lockCheck(sb, id, opts.expected, me.email);
  if (lock.conflict) return { ok: false, message: lock.conflict };

  // ── the waybills (only when something that is printed on them changes; a note alone never touches Econt) ──
  const relabel: ShipmentRow[] = [];
  if (changes.some((c) => c.label_affecting)) {
    const rows = (await shipmentsEnabled(sb)) ? ((await readShipments(sb, [id])).get(id) ?? []) : [];
    const mixed = rows.filter((r) => r.status !== "cancelled").length > 1;
    if (!rows.length) {
      if (ORDER_GONE.has(order.status) || String(order.tracking_number ?? "").trim()) return { ok: false, message: IN_ECONT_MESSAGE };
      if (order.econt_label_status === "created" && order.econt_shipment_number) {
        return { ok: false, message: `Поръчката има товарителница ${order.econt_shipment_number} от старата система: анулирай я първо от картата, после редактирай.` };
      }
    }
    for (const p of rows) {
      const accepted = p.econt_label_status === "created" && p.econt_shipment_number ? await shipmentAcceptedByEcont(sb, p) : false;
      const plan = parcelEditPlan(p, accepted);
      const num = p.econt_shipment_number || p.tracking_number;
      if (plan === "in_econt") return { ok: false, message: `${IN_ECONT_MESSAGE}${num ? ` Товарителница ${num}${who(p, mixed)}.` : ""}` };
      if (plan === "busy") return { ok: false, message: `Товарителницата${who(p, mixed)} в момента се създава. Опитай пак след минута.` };
      if (plan === "unknown") {
        return { ok: false, message: labelMode() === "off"
          ? `Пратката${who(p, mixed)} има товарителница ${num}, а товарителниците от панела са изключени: анулирай я в Еконт и чак тогава редактирай.`
          : `Еконт не отговаря дали е приел пратката${who(p, mixed)} (${num}). Нищо не е променено. Опитай пак след минута.` };
      }
      if (plan === "relabel") relabel.push(p);
    }
    if (relabel.length) {
      if (!opts.relabelOk) {
        const nums = relabel.map((p) => `${p.econt_shipment_number}${who(p, mixed)}`).join(", ");
        return { ok: false, message: "", confirm: `${RELABEL_WARNING}\n\nСтара: ${nums} (ще бъде анулирана в Еконт).\nНовият етикет трябва да се принтира наново.` };
      }
      const stale = await staleBuildBlock(opts.clientBuild);
      if (stale) return { ok: false, message: stale };
    }
  }

  // ── 1. annul the old waybills (nothing saved yet: a failure leaves the order exactly as it was) ──
  const annulled: ShipmentRow[] = [];
  for (const p of relabel) {
    const r = await cancelShipmentLabel(sb, p.id);
    if (!r.ok || r.state !== "cancelled") {
      const back = await remake(sb, annulled, opts.clientBuild);
      const why = r.state === "accepted" ? IN_ECONT_MESSAGE : r.message || "Анулирането в Еконт не успя.";
      revalidatePath(ORDERS_PATH);
      return { ok: false, message: `${why} Данните НЕ са променени.${back}` };
    }
    annulled.push(p);
  }

  // ── 2. save (optimistic lock: only while nobody changed the order since the card was shown) ──
  let q = sb.from("orders").update(patch).eq("id", id);
  if (lock.token) q = q.eq("updated_at", lock.token);
  const { data: saved, error: saveErr } = await q.select("id");
  if (saveErr || !saved?.length) {
    const back = await remake(sb, annulled, opts.clientBuild);
    revalidatePath(ORDERS_PATH);
    return { ok: false, message: `${saveErr ? `База данни: ${saveErr.message}` : CHANGED_JUST_NOW}${back}` };
  }
  await logChanges(sb, id, changes, me);

  // ── 3. the new waybills, with the new data ──
  const made: string[] = [];
  const failed: string[] = [];
  for (const p of annulled) {
    const r = await createShipmentLabel(sb, p.id, { clientBuild: opts.clientBuild });
    if (r.ok) made.push(r.shipmentNumber); else failed.push(r.error);
  }
  revalidatePath(ORDERS_PATH);
  const fields = changes.map((c) => c.label).join(", ");
  if (!annulled.length) return { ok: true, message: `Запазено (${fields}).` };
  if (!failed.length) return { ok: true, message: `Запазено (${fields}). Нова товарителница ${made.join(" + ")}: принтирай новия етикет (старият е анулиран).` };
  return { ok: false, message: `Данните са запазени (${fields}) и старата товарителница е анулирана, но новата не е създадена: ${failed.join(" / ")} Натисни „Опитай пак“ на пратката.` };
}

/** Annulled, then the edit could not go on: the same waybill is made again with the order's (unchanged) data. */
async function remake(sb: SupabaseClient, rows: ShipmentRow[], clientBuild?: string): Promise<string> {
  if (!rows.length) return "";
  const out: string[] = [];
  for (const p of rows) {
    const r = await createShipmentLabel(sb, p.id, { clientBuild });
    out.push(r.ok ? `товарителница ${r.shipmentNumber} е направена отново със старите данни` : `товарителницата трябва да се създаде отново („Опитай пак“): ${r.error}`);
  }
  return ` (${out.join("; ")})`;
}

async function logChanges(sb: SupabaseClient, orderId: number, changes: FieldChange[], me: { userId: string; email: string | null }): Promise<void> {
  const { count } = await sb.from("order_status_log").select("order_id", { count: "exact", head: true }).eq("order_id", orderId);
  const rows = changes.map((c, i) => ({
    order_id: orderId, ...historyRow(c), changed_by: me.userId, changed_by_email: me.email, change_number: (count ?? 0) + 1 + i,
  }));
  const { error } = await sb.from("order_status_log").insert(rows);
  if (error) console.error("[edit] history write failed", orderId, error.message);
}
