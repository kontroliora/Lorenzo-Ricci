// "За пращане днес" (owner, 01.12.2026): the one simple screen of Коко (group 'main') and Деивид (group 'womens_jewelry').
// Server side only. It works on PARCELS (order_shipments, lib/shipments.ts): a mixed order shows Коко only HIS parcel (his lines,
// his cash-on-delivery amount) and Деивид only his, each with the note "Смесена поръчка — другата част се праща отделно".
// The group of the signed-in person comes from the SERVER (session / partner cookie), never from the browser, and every parcel id
// sent back is re-checked against it: nobody can act on the other person's parcel by sending its id.
//
// Flow of one parcel:  потвърдена поръчка, без товарителница -> "Създай" -> създадена -> "Принтирай" (printed_at + history "печат")
//                      -> "Пакетирано и предадено" -> parcel 'shipped' with its waybill as tracking number -> off the list.
//                      The ORDER becomes 'shipped' when every parcel of it is (syncOrderFromShipments).
// A DEMO label (ECONT_LABELS_MODE=demo) is never "shipped": the hand-over only notes it.
// Every action leaves a history row (order_status_log) naming the person; sender changes go to shipping_senders_log.

import type { SupabaseClient } from "@supabase/supabase-js";
import { createShipmentLabel, labelMode, mergeLabelPdfs, readSender, type LabelRow } from "./econt-shipping";
import { labelBlockReason, isOfficeDelivery, NO_SENDER, type SenderGroup } from "./econt-shipping-core";
import { ensureShipmentsMany, readShipment, syncOrderFromShipments, type ShipmentRow } from "./shipments";
import { MIXED_NOTE, type ShipGroupKey } from "./shipment-split";
import { hasCardMoney } from "./payments";
import { getOfficeList, officeLabel } from "./econt-offices";
import { isRoOrder } from "./market";

export type ShipGroup = Extract<SenderGroup, "main" | "womens_jewelry">;
const PART: Record<ShipGroup, ShipGroupKey> = { main: "fulfillment", womens_jewelry: "partner" };
/** Who acts: an admin (uid set: the DB triggers also name him) or the partner (no Supabase user: the email names him). */
export type ShipActor = { uid: string | null; email: string; name: string };

export type ShipRow = {
  id: number;               // the PARCEL id (order_shipments.id)
  ref: string;
  name: string;
  products: string[];       // this parcel's lines only
  place: string;            // "Офис: ..." or "Адрес: град, адрес"
  city: string | null;
  cod: number;              // what this parcel collects (0 = paid by card)
  paidByCard: boolean;
  mixed: string | null;     // the note when the order has a second parcel
  state: "none" | "pending" | "created" | "error";
  number: string | null;
  printed: boolean;
  error: string | null;     // plain Bulgarian, never Econt's technical text
  officePick: boolean;      // the customer's office was not recognised: offer the office list
};
export type ShipSender = { officeCode: string | null; officeName: string | null; name: string; phone: string; missing: boolean };

type Row = LabelRow;

/** The order may be shipped from this screen at all: confirmed, Bulgarian, not fake. */
const shippableOrder = (o: Row) => o.status === "confirmed" && !isRoOrder(o) && !o.is_international && !o.excluded_from_stock && (o.source_site ?? "lorenzo-ricci") !== "chronobg";
/** The parcel is this person's and still to do. */
const mineToDo = (s: ShipmentRow, group: ShipGroup) => s.ship_group === PART[group] && s.status === "pending" && !s.handed_over_at;

/** Econt / system error -> one plain sentence for the person packing (no codes, no English). */
export function plainError(raw: string | null | undefined): { text: string; officePick: boolean } {
  const t = String(raw ?? "");
  if (/друг куриер/i.test(t)) return { text: "Адресът е на офис на Спиди (или друг куриер), не на Еконт. Обади се на клиента, избери офис на Еконт от списъка и натисни „Опитай пак“.", officePick: true };
  if (/може вече да е създадена/i.test(t)) return { text: "Еконт не отговори. Товарителницата може вече да е създадена: обади се на Давид, не създавай нова.", officePick: false };
  if (/Офисът не е разпознат/i.test(t)) return { text: "Офисът на клиента не е разпознат. Избери го от списъка и натисни „Опитай пак“.", officePick: true };
  if (t.includes(NO_SENDER) || /подател/i.test(t)) return { text: "Липсва лице за контакт (име или телефон). Попълни ги и опитай пак.", officePick: false };
  if (/изключени/i.test(t)) return { text: "Създаването на товарителници още не е включено. Обади се на Давид.", officePick: false };
  if (/отказана|анулирана/i.test(t)) return { text: "Поръчката е отказана. Не я изпращай.", officePick: false };
  if (/карта|Stripe|плащане/i.test(t)) return { text: "Има проблем с плащането. Не изпращай, обади се на Давид.", officePick: false };
  if (/телефон/i.test(t)) return { text: "Телефонът на клиента е грешен. Обади се на Давид.", officePick: false };
  if (/адрес|град|населено|улица|пощенски/i.test(t)) return { text: "Адресът на клиента е непълен. Обади се на Давид.", officePick: false };
  if (/в момента се създава/i.test(t)) return { text: "Товарителницата се създава в момента. Изчакай малко.", officePick: false };
  if (/Списъкът с офиси/i.test(t)) return { text: "Еконт не отговаря. Опитай пак след минута.", officePick: false };
  return { text: "Еконт не прие товарителницата. Опитай пак, а ако пак не стане, обади се на Давид.", officePick: false };
}

const productLines = (s: ShipmentRow): string[] =>
  s.items.map((l) => {
    const q = Math.max(1, Number(l.quantity ?? l.qty ?? 1) || 1);
    const n = String(l.name ?? "продукт").replace(/^ПОДАРЪК:\s*/, "");
    return `${l.gift ? "подарък: " : ""}${q > 1 ? `${n} × ${q}` : n}`;
  });

function placeOf(o: Row): string {
  const addr = String(o.address ?? "").trim(), city = String(o.city ?? "").trim();
  if (isOfficeDelivery(o)) return `Офис: ${addr || city || "—"}`;
  return `Адрес: ${[city, addr].filter(Boolean).join(", ") || "—"}`;
}

/** This person's parcels still to do, with their orders, oldest order first. */
async function myParcels(sb: SupabaseClient, group: ShipGroup): Promise<{ s: ShipmentRow; o: Row }[]> {
  const { data, error } = await sb.from("orders").select("*").eq("status", "confirmed").order("created_at", { ascending: true }).limit(500);
  if (error) throw new Error(error.message);
  const orders = ((data ?? []) as Row[]).filter(shippableOrder);
  const ships = await ensureShipmentsMany(sb, orders as never);
  return orders.flatMap((o) => (ships.get(o.id) ?? []).filter((s) => mineToDo(s, group)).map((s) => ({ s, o })));
}

/** The list of the screen. Only this person's parcels (and only their lines and amount) ever leave the server. */
export async function listShipToday(sb: SupabaseClient, group: ShipGroup): Promise<ShipRow[]> {
  return (await myParcels(sb, group)).map(({ s, o }) => {
    const st = (["pending", "created", "error"].includes(String(s.econt_label_status)) ? s.econt_label_status : "none") as ShipRow["state"];
    const blocked = st === "none" ? labelBlockReason({ ...o, items: s.items as Row["items"], cod_override: s.cod_amount }) : null;
    const err = st === "error" ? plainError(s.econt_label_error) : blocked ? plainError(blocked) : null;
    return {
      id: s.id, ref: o.order_ref ?? `#${o.id}`, name: String(o.name ?? "—"), products: productLines(s), place: placeOf(o), city: o.city ?? null,
      cod: s.cod_amount, paidByCard: hasCardMoney(o), mixed: s.mixed ? MIXED_NOTE : null,
      state: blocked ? "error" : st, number: st === "created" ? s.econt_shipment_number ?? null : null,
      printed: !!s.printed_at, error: err?.text ?? null, officePick: !!err?.officePick,
    };
  });
}

async function log(sb: SupabaseClient, orderId: number, what: string, detail: string, who: ShipActor): Promise<void> {
  const { count } = await sb.from("order_status_log").select("order_id", { count: "exact", head: true }).eq("order_id", orderId);
  const { error } = await sb.from("order_status_log").insert({
    order_id: orderId, old_status: what, new_status: detail, changed_by: who.uid, changed_by_email: who.email, change_number: (count ?? 0) + 1,
  });
  if (error) console.error("[ship-today] log failed", orderId, error.message);
}

/** The parcel, only when it is this person's and still to do on a shippable order. */
async function mineOrNull(sb: SupabaseClient, id: number, group: ShipGroup): Promise<{ s: ShipmentRow; o: Row } | null> {
  const s = await readShipment(sb, id);
  if (!s || !mineToDo(s, group)) return null;
  const { data } = await sb.from("orders").select("*").eq("id", s.order_id).maybeSingle();
  return data && shippableOrder(data as Row) ? { s, o: data as Row } : null;
}

const NOT_YOURS = "Тази пратка не е в твоя списък.";
const partTag = (s: ShipmentRow) => (s.mixed ? (s.ship_group === "partner" ? " (пратка Деивид)" : " (пратка Коко)") : "");

/** Create the label of ONE parcel (the screen calls it one by one, to show "7 от 12…"). */
export async function shipCreate(sb: SupabaseClient, group: ShipGroup, id: number, who: ShipActor, retry = false): Promise<{ ok: boolean; message: string }> {
  const m = await mineOrNull(sb, id, group);
  if (!m) return { ok: false, message: NOT_YOURS };
  if (labelMode() === "off") return { ok: false, message: plainError("изключени").text };
  const r = await createShipmentLabel(sb, id, { retryStale: retry });
  // the label trigger names an admin by uid; the partner has none, so his action gets its own row
  if (!who.uid) await log(sb, m.o.id, "товарителница", `${r.ok ? `създадена № ${r.shipmentNumber}` : "опит за създаване"}${partTag(m.s)} (${who.name})`, who);
  return r.ok ? { ok: true, message: `Създадена № ${r.shipmentNumber}` } : { ok: false, message: plainError(r.error).text };
}

/** Manual office pick (office not recognised) -> saved on the order (the receiver is one), then this parcel's label again. */
export async function shipSetOffice(sb: SupabaseClient, group: ShipGroup, id: number, code: string, who: ShipActor): Promise<{ ok: boolean; message: string }> {
  const m = await mineOrNull(sb, id, group);
  if (!m) return { ok: false, message: NOT_YOURS };
  const list = await getOfficeList();
  const office = list?.offices.find((x) => x.c === String(code).trim());
  if (!office) return { ok: false, message: "Избери офис от списъка." };
  // the chosen office becomes the delivery address (as the checkout writes it); the old text stays in the history row
  const city = list?.cities.find((c) => c.i === office.i)?.n ?? null;
  const { error } = await sb.from("orders").update({ econt_office_code: office.c, courier: "econt", address: officeLabel(office), ...(city ? { city } : {}) }).eq("id", m.o.id);
  if (error) return { ok: false, message: "Не успях да запиша офиса. Опитай пак." };
  const was = [m.o.city, m.o.address].filter(Boolean).join(", ").slice(0, 200);
  await log(sb, m.o.id, "офис", `избран ${office.n} (${office.c})${was ? ` (беше: ${was})` : ""} (${who.name})`, who);
  return shipCreate(sb, group, id, who, true);
}

/** Econt offices for the manual pick: the customer's city first (then all). */
export async function shipOffices(city: string | null): Promise<{ c: string; n: string; a: string }[]> {
  const list = await getOfficeList();
  if (!list) return [];
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const ids = new Set(list.cities.filter((c) => city && norm(c.n) === norm(city)).map((c) => c.i));
  const pick = ids.size ? list.offices.filter((o) => ids.has(o.i)) : list.offices;
  return pick.map((o) => ({ c: o.c, n: o.n, a: o.a ?? "" }));
}

/** One merged PDF of every created, not yet printed label of this person's parcels; each gets printed_at + a "печат" row. */
export async function shipPrint(sb: SupabaseClient, group: ShipGroup, who: ShipActor): Promise<{ ok: boolean; message: string; pdfBase64?: string; links: { ref: string; url: string }[] }> {
  const todo = (await myParcels(sb, group)).filter(({ s }) => s.econt_label_status === "created" && s.econt_label_pdf_url && !s.printed_at);
  if (!todo.length) return { ok: false, message: "Няма нови етикети за принтиране.", links: [] };
  const rows = todo.map(({ s, o }) => ({ ...o, econt_label_pdf_url: s.econt_label_pdf_url, econt_shipment_number: s.econt_shipment_number }));
  const { pdf, failed } = await mergeLabelPdfs(rows);
  const now = new Date().toISOString();
  for (let i = 0; i < todo.length; i++) {
    const { s, o } = todo[i];
    await sb.from("order_shipments").update({ printed_at: now }).eq("id", s.id).is("printed_at", null);
    await log(sb, o.id, "печат", `${failed.includes(rows[i]) ? "етикет (отделен линк)" : "общ PDF"} № ${s.econt_shipment_number}${partTag(s)} (${who.name})`, who);
  }
  const links = failed.map((o) => ({ ref: o.order_ref ?? `#${o.id}`, url: o.econt_label_pdf_url ?? "" })).filter((l) => l.url);
  return {
    ok: !!pdf || links.length > 0,
    message: pdf ? `${todo.length - failed.length} етикета в един файл.` : "Етикетите не можаха да се съберат в един файл: отвори ги един по един.",
    pdfBase64: pdf ? Buffer.from(pdf).toString("base64") : undefined,
    links,
  };
}

/** "Пакетирано и предадено": every printed parcel of this person -> shipped (its waybill = tracking); the order follows when all are. */
export async function shipHandOver(sb: SupabaseClient, group: ShipGroup, ids: number[], who: ShipActor): Promise<{ ok: boolean; message: string; done: number }> {
  const want = new Set(ids);
  const todo = (await myParcels(sb, group)).filter(({ s }) => want.has(s.id) && s.econt_label_status === "created" && s.econt_shipment_number && s.printed_at);
  let done = 0;
  const now = new Date().toISOString();
  for (const { s, o } of todo) {
    const num = String(s.econt_shipment_number);
    const demo = s.econt_label_account === "demo";
    // a demo label is only noted as handed over: it never makes the parcel (or the order) 'shipped'
    const patch = demo ? { handed_over_at: now } : { handed_over_at: now, status: "shipped", tracking_number: num, shipped_at: now };
    const { data } = await sb.from("order_shipments").update(patch).eq("id", s.id).eq("status", "pending").eq("econt_label_status", "created").select("id");
    if (!data?.length) continue;
    // the order may have been cancelled meanwhile: then the parcel goes back and nothing is shipped
    const { data: ord } = await sb.from("orders").select("status").eq("id", o.id).maybeSingle();
    if ((ord as { status?: string } | null)?.status !== "confirmed") {
      await sb.from("order_shipments").update({ handed_over_at: null, status: "pending", tracking_number: null, shipped_at: null }).eq("id", s.id);
      continue;
    }
    done++;
    await log(sb, o.id, "предадено", `пакетирано и предадено на Еконт № ${num}${partTag(s)}${demo ? " (демо, не е изпратена)" : ""} (${who.name})`, who);
    if (!demo) await syncOrderFromShipments(sb, o.id);
  }
  const skipped = ids.length - done;
  return { ok: done > 0, done, message: done ? `${done} ${done === 1 ? "пратка е отбелязана" : "пратки са отбелязани"} като предадени.${skipped ? ` ${skipped} не бяха (променени междувременно).` : ""}` : "Нищо не беше отбелязано: списъкът се е променил. Презареди." };
}

// ── The sender of the group (name + phone filled by the person himself; the office stays the owner's) ──

export async function shipSender(sb: SupabaseClient, group: ShipGroup): Promise<ShipSender> {
  const row = await readSender(sb, group);
  const code = row?.econt_office_code ?? null;
  let officeName: string | null = null;
  if (code) { const list = await getOfficeList().catch(() => null); const o = list?.offices.find((x) => x.c === code); officeName = o ? `${o.n}${o.a ? `, ${o.a}` : ""}` : null; }
  const name = String(row?.sender_name ?? "").trim(), phone = String(row?.sender_phone ?? "").trim();
  return { officeCode: code, officeName, name, phone, missing: !name || !phone.replace(/\D/g, "") };
}

export async function shipSaveSender(sb: SupabaseClient, group: ShipGroup, name: string, phone: string, who: ShipActor): Promise<{ ok: boolean; message: string }> {
  const n = String(name ?? "").replace(/\s+/g, " ").trim();
  const p = String(phone ?? "").replace(/[^\d+]/g, "");
  if (n.split(" ").length < 2 || n.length < 5) return { ok: false, message: "Напиши име и фамилия." };
  if (p.replace(/\D/g, "").length < 9) return { ok: false, message: "Напиши телефон (поне 9 цифри)." };
  const { data, error } = await sb.from("shipping_senders").update({ sender_name: n, sender_phone: p, updated_by: who.email }).eq("sender_group", group).select("sender_group");
  if (error || !data?.length) return { ok: false, message: "Не успях да запиша. Опитай пак." };
  return { ok: true, message: "Записано." };
}
