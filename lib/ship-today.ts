// "За пращане днес" (owner, 01.12.2026): the one simple screen of Коко (group 'main') and Деивид (group 'womens_jewelry').
// Server side only. It works on PARCELS (order_shipments, lib/shipments.ts): a mixed order shows Коко only HIS parcel (his lines,
// his cash-on-delivery amount) and Деивид only his, each with the note "Смесена поръчка — другата част се праща отделно".
// The group of the signed-in person comes from the SERVER (session / partner cookie), never from the browser, and every parcel id
// sent back is re-checked against it: nobody can act on the other person's parcel by sending its id.
//
// Flow of one parcel:  потвърдена поръчка, без товарителница -> "Създай" -> създадена -> "Принтирай" (printed_at + history "печат")
//                      -> the person takes it to Econt; once Econt reports it ACCEPTED (promoteAcceptedLabels, crons) the parcel
//                      is 'shipped' with its waybill as tracking number -> off the list ("Пакетирано и предадено" removed 02.12.2026).
//                      Created 24 h+ ago and still not accepted: a yellow "Не е предадена в Еконт" (signal only).
//                      The ORDER becomes 'shipped' when every parcel of it is (syncOrderFromShipments).
// A DEMO label (ECONT_LABELS_MODE=demo) is never "shipped": the hand-over only notes it.
// Every action leaves a history row (order_status_log) naming the person; sender changes go to shipping_senders_log.

import type { SupabaseClient } from "@supabase/supabase-js";
import { cancelShipmentLabel, createShipmentLabel, labelMode, lookupWaybill, mergeLabelPdfs, readSender, saveManualWaybill, type LabelRow } from "./econt-shipping";
import { labelBlockReason, labelCodOf, isOfficeDelivery, NO_SENDER, type SenderGroup } from "./econt-shipping-core";
import { ensureShipmentsMany, readShipment, syncOrderFromShipments, type ShipmentRow } from "./shipments";
import { type ShipGroupKey } from "./shipment-split";
import { kokoCancelBlock, noDeliveryReason } from "./cancel-no-label";
import { mixedInfo, type MixedInfo } from "./mixed-view";
import { hasCardMoney } from "./payments";
import { getOfficeList, officeLabel } from "./econt-offices";
import { NO_TEST_OFFICE } from "./econt-address";
import { isRoOrder } from "./market";
import { getCatalogProductBySlug } from "./products";

export type ShipGroup = Extract<SenderGroup, "main" | "womens_jewelry">;
const PART: Record<ShipGroup, ShipGroupKey> = { main: "fulfillment", womens_jewelry: "partner" };
/** Who acts: an admin (uid set: the DB triggers also name him) or the partner (no Supabase user: the email names him). */
export type ShipActor = { uid: string | null; email: string; name: string };

export type ShipRow = {
  id: number;               // the PARCEL id (order_shipments.id)
  ref: string;
  name: string;
  orderedAt: string | null; // when the CUSTOMER placed the order (orders.created_at), as "За обаждане" shows it (owner 05.12.2026)
  products: string[];       // this parcel's lines only
  pics: { name: string; src: string | null }[];   // one per line: the product's catalog photo (owner 05.12.2026), null = none
  place: string;            // "Офис: ..." or "Адрес: град, адрес"
  city: string | null;
  cod: number;              // what the waybill collects: the goods only (0 = paid by card); the receiver pays the delivery to Econt
  shipping: number;         // the delivery fee in this parcel's amount (paid by the receiver to Econt on a COD label)
  paidByCard: boolean;
  mixed: Pick<MixedInfo, "badge" | "lines"> | null;   // "СМЕСЕНА · 2 пратки" + what I send / the other parcel (lib/mixed-view.ts)
  state: "none" | "pending" | "created" | "error";
  number: string | null;
  printed: boolean;
  error: string | null;     // plain Bulgarian, never Econt's technical text
  officePick: boolean;      // the customer's office / address was not recognised: offer the office list
  officeRequired: boolean;  // "Опитай пак" only with an office picked (another courier's / unknown office)
  manualOk: boolean;        // red (or Econt did not answer): "Въведи номер на товарителница ръчно" is offered
  noRetry: boolean;         // Econt did not answer on "create": never "Опитай пак" / bulk create (it may exist: a second one)
  notHanded: boolean;       // label created 24 h+ ago and Econt has still not accepted the parcel: first in the list, red (owner 05.12.2026)
  labelAt: string | null;   // when its label was made (for "етикетът е от ...")
  manual: boolean;          // its waybill was typed in by hand (made in Econt's app: printed there)
  cancelReason: string | null;   // Econt refused the address: the reason the cancel is saved with (lib/cancel-no-label.ts)
  phone: string | null;     // the customer's phone (to call about the address / office)
  notes: string[];          // the order's note + call comments (delivery wishes ...), as on the order card
};
/** "Въведи номер ръчно": saved, or why not. confirm: the number exists but something differs - saved only after an explicit "yes". */
export type ManualResult = { ok: boolean; message: string; confirm?: boolean };
export type ShipSender = { officeCode: string | null; officeName: string | null; name: string; phone: string; missing: boolean };

type Row = LabelRow;

/** The order may be shipped from this screen at all: confirmed, Bulgarian, not fake. */
const shippableOrder = (o: Row) => o.status === "confirmed" && !isRoOrder(o) && !o.is_international && !o.excluded_from_stock && (o.source_site ?? "lorenzo-ricci") !== "chronobg";
/** The parcel is this person's and still to do. */
const mineToDo = (s: ShipmentRow, group: ShipGroup) => s.ship_group === PART[group] && s.status === "pending" && !s.handed_over_at;

/** Econt / system error -> the REASON in one short plain sentence (no codes, no English). manual: the person may make the waybill in
 *  Econt's app and type its number in (never for a cancelled order or a payment problem: that parcel must not go at all). */
const TECH = /[A-Z][A-Z0-9]*_[A-Z0-9_]{3,}|достъп|акаунт|профил|HTTP \d{3}|Неочаквана|parameter|exception|null/i;
/** officePick = offer Econt's office list; officeRequired = "Опитай пак" only once an office is picked (another courier's / unknown office).
 *  An unclear door address offers the list too, but "Опитай пак" stays open (the address may have been fixed with "✎ Редактирай данни"). */
export function plainError(raw: string | null | undefined): { text: string; officePick: boolean; officeRequired: boolean; manual: boolean } {
  const t = String(raw ?? "");
  const r = (text: string, officePick = false, manual = true, officeRequired = officePick) => ({ text, officePick, officeRequired, manual });
  // automatic retries (04.12.2026): say that the system tries by itself, so nobody clicks or calls for nothing
  if (/Еконтомат/i.test(t) && /Преглед/.test(t)) return r("Еконтомат не позволява „Преглед“ и „Тест“. Звънни на клиента да избере офис на Еконт (не Еконтомат) и го избери тук.", true, true, true);
  if (NO_TEST_OFFICE.test(t)) return r("В тази Еконт Точка няма „Тест“. Звънни на клиента да избере друг офис на Еконт и го избери тук.", true, true, true);
  if (/без „Преглед“/.test(t)) return r("Товарителницата щеше да е без „Преглед“ и „Тест“, затова не е създадена. Кажи на Давид.", false, false);
  if (/панелът се обнови/i.test(t)) return /повторният опит/.test(t)
    ? r("Товарителницата не излезе: панелът се обнови точно тогава (два пъти). Натисни „Опитай пак“.", false, false)
    : r("Товарителницата не излезе: панелът се обнови точно тогава. Системата опитва сама след 30 сек.", false, false);
  if (/временно преустановен/i.test(t)) {
    const place = t.match(/не приема пратки за ([^(;.]+)/)?.[1]?.trim();
    const where = place ? ` за ${place}` : " за адреса на клиента";
    return /24 ч нови опити без успех/.test(t)
      ? r(`Еконт вече 24 ч не приема пратки${where}. Звънни на клиента да избере офис на Еконт и го избери тук.`, true, true, false)
      : r(`Еконт временно не приема пратки${where}. Системата опитва сама на всеки 2 ч. Не прави нищо засега.`, false, false);
  }
  // no street / number at all ("Old house", only the village name): only the customer can say where
  if (/недостатъчна|добавите и номер|номер на улица/i.test(t)) return r("Адресът е непълен (няма улица и номер). Звънни на клиента: точен адрес (поправи го с „✎ Редактирай данни“) или офис на Еконт (избери го тук).", true, true, false);
  if (/иска от получателя/i.test(t)) return r("Еконт иска такса за доставката от клиента (трябва да плащаме ние). Кажи на Давид.", false, false);
  if (/друг куриер/i.test(t)) return r("Адресът е офис на Спиди (или друг куриер), не на Еконт. Обади се на клиента и избери офис на Еконт.", true);
  if (/може вече да е създадена/i.test(t)) return r("Еконт не отговори: товарителницата може вече да е създадена. Провери в приложението на Еконт, не прави нова.");
  if (/Офисът не е разпознат/i.test(t)) return r("Еконт не разпозна офиса на клиента. Избери го от списъка.", true);
  if (/Липсва офис на Еконт/i.test(t)) return r("Липсва офис на Еконт. Избери го от списъка.", true);
  if (t.includes(NO_SENDER) || /подател/i.test(t)) return r("Липсва подател (име или телефон за контакт). Кажи на Давид.");
  if (/изключени/i.test(t)) return r("Автоматичните товарителници са изключени.");
  if (/отказана|анулирана/i.test(t)) return r("Поръчката е отказана. Не я изпращай.", false, false);
  if (/карта|Stripe|плащане/i.test(t)) return r("Проблем с плащането с карта. Не изпращай, обади се на Давид.", false, false);
  if (/няма име/i.test(t)) return r("Липсва име на получателя.");
  if (/няма телефон/i.test(t)) return r("Липсва телефон на клиента.");
  if (/телефон/i.test(t)) return r("Еконт не прие телефона на клиента.");
  if (/Непълен адрес/i.test(t)) return r("Адресът на клиента е непълен.");
  if (/адрес|град|населено|улица|пощенски|postal|settlement|address/i.test(t)) return r("Еконт не разпозна адреса на клиента. Звънни на клиента за точния адрес (поправи го с „✎ Редактирай данни“) или избери офис на Еконт тук.", true, true, false);
  if (/сумата е 0/i.test(t)) return r("Наложеният платеж е 0. Обади се на Давид.", false, false);
  if (/в момента се създава/i.test(t)) return r("Товарителницата се създава в момента. Изчакай малко.", false, false);
  if (/Списъкът с офиси|не отговаря/i.test(t)) return r("Еконт не отговаря. Опитай пак след минута.");
  // anything else: Econt's own words when they are plain Bulgarian, else a plain line
  const own = t.replace(/^Еконт:\s*/, "").trim();
  return r(own && !TECH.test(own) && /[а-я]/i.test(own) ? `Еконт не прие товарителницата: ${own.slice(0, 160)}` : "Еконт не прие товарителницата.");
}

/** The photo of each line, as on the order card (the product's main catalog image). */
const productPics = (s: ShipmentRow): ShipRow["pics"] =>
  s.items.map((l) => {
    const slug = String((l as { slug?: unknown }).slug ?? "").trim();
    const src = slug ? getCatalogProductBySlug(slug)?.coverImage?.src ?? null : null;
    return { name: String(l.name ?? "продукт").replace(/^ПОДАРЪК:\s*/, ""), src: typeof src === "string" ? src : null };
  });

/** Paid by card / Revolut and stopped only because the office is an Еконтомат (no Преглед / Тест there): fine since 05.12.2026. */
export const apsCardOk = (s: Pick<ShipmentRow, "econt_label_status" | "econt_label_error">, o: Row) =>
  s.econt_label_status === "error" && hasCardMoney(o) && /Еконтомат/i.test(String(s.econt_label_error ?? ""));

const productLines = (s: ShipmentRow): string[] =>
  s.items.map((l) => {
    const q = Math.max(1, Number(l.quantity ?? l.qty ?? 1) || 1);
    const n = String(l.name ?? "продукт").replace(/^ПОДАРЪК:\s*/, "");
    return `${l.gift ? "подарък: " : ""}${q > 1 ? `${n} × ${q}` : n}`;
  });

/** The mixed block for the person who ships `mine` (only text: the other parcel's lines and status, never its money). */
function mixedOf(all: ShipmentRow[], mine: ShipGroupKey, o: Row): Pick<MixedInfo, "badge" | "lines"> | null {
  const m = mixedInfo(all, mine, { card: hasCardMoney(o), fee: Math.min(Number(o.total) || 0, Number((o as { shipping_cost?: unknown }).shipping_cost) || 0) });
  return m ? { badge: m.badge, lines: m.lines } : null;
}

function placeOf(o: Row): string {
  const addr = String(o.address ?? "").trim(), city = String(o.city ?? "").trim();
  if (isOfficeDelivery(o)) return `Офис: ${addr || city || "—"}`;
  return `Адрес: ${[city, addr].filter(Boolean).join(", ") || "—"}`;
}

/** This person's parcels still to do, with their orders: MIXED orders first (owner, 02.12.2026), then oldest order first. */
async function myParcels(sb: SupabaseClient, group: ShipGroup): Promise<{ s: ShipmentRow; o: Row; all: ShipmentRow[] }[]> {
  const { data, error } = await sb.from("orders").select("*").eq("status", "confirmed").order("created_at", { ascending: true }).limit(500);
  if (error) throw new Error(error.message);
  const orders = ((data ?? []) as Row[]).filter(shippableOrder);
  const ships = await ensureShipmentsMany(sb, orders as never);
  const list = orders.flatMap((o) => (ships.get(o.id) ?? []).filter((s) => mineToDo(s, group)).map((s) => ({ s, o, all: ships.get(o.id) ?? [] })));
  return [...list.filter((x) => x.s.mixed), ...list.filter((x) => !x.s.mixed)];   // stable: each half keeps the oldest-first order
}

/** The list of the screen. Only this person's parcels (and only their lines and amount) ever leave the server. */
export async function listShipToday(sb: SupabaseClient, group: ShipGroup): Promise<ShipRow[]> {
  const rows = (await myParcels(sb, group)).map(({ s, o, all }) => {
    const st0 = (["pending", "created", "error"].includes(String(s.econt_label_status)) ? s.econt_label_status : "none") as ShipRow["state"];
    const st: ShipRow["state"] = apsCardOk(s, o) ? "none" : st0;   // card + Еконтомат: ready to "Създай" again
    const blocked = st === "none" ? labelBlockReason({ ...o, items: s.items as Row["items"], cod_override: labelCodOf(s) }) : null;
    // Econt did not answer on "create": still 'pending', but the label may exist there -> red, with the manual number
    const stuck = st === "pending" && /може вече да е създадена/.test(String(s.econt_label_error ?? ""));
    const err = st === "error" || stuck ? plainError(s.econt_label_error) : blocked ? plainError(blocked) : null;
    const off = labelMode() === "off";
    return {
      id: s.id, ref: o.order_ref ?? `#${o.id}`, name: String(o.name ?? "—"), orderedAt: (o as { created_at?: string | null }).created_at ?? null, products: productLines(s), pics: productPics(s), place: placeOf(o), city: o.city ?? null,
      cod: labelCodOf(s), shipping: s.cod_amount > 0 ? s.shipping_amount : 0, paidByCard: hasCardMoney(o),
      mixed: s.mixed ? mixedOf(all, s.ship_group, o) : null,
      state: blocked || stuck ? "error" : st, number: st === "created" ? s.econt_shipment_number ?? null : null,
      printed: !!s.printed_at, error: err?.text ?? null, officePick: !!err?.officePick && !stuck, officeRequired: !!err?.officeRequired && !stuck,
      manualOk: (!!err && err.manual) || (off && st === "none" && !blocked) || (s.econt_label_status === "cancelled" && !blocked),
      noRetry: stuck, cancelReason: noDeliveryReason(s),
      notHanded: st === "created" && !!s.econt_label_created_at && Date.now() - new Date(s.econt_label_created_at).getTime() > 24 * 3_600_000,
      manual: st === "created" && !s.econt_label_pdf_url,
      phone: String(o.phone ?? "").trim() || null,
      notes: [String((o as { notes?: string | null }).notes ?? "").trim(), ...String((o as { call_notes?: string | null }).call_notes ?? "").split("\n").map((x) => x.trim())].filter(Boolean),
      labelAt: st === "created" ? s.econt_label_created_at ?? null : null,
    };
  });
  // a label Econt has not taken for 24 h+ goes to the TOP, in red (owner 05.12.2026); the rest keep their order
  return [...rows.filter((r) => r.notHanded), ...rows.filter((r) => !r.notHanded)];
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

/** "✕ Откажи поръчката" from the parcel (owner 04.12.2026: Деивид has confirmed orders that the customer cancels after all).
 *  May this parcel's ORDER be cancelled from here? A card-paid order never: its cancel refunds in Stripe (the owner, from the order card). */
/** koko: Коко himself presses it - only an order of his, only while it has no waybill (owner 22.12.2026). */
export async function shipCancelTarget(sb: SupabaseClient, group: ShipGroup, id: number, koko = false): Promise<{ ok: true; orderId: number; ref: string; reason: string | null } | { ok: false; message: string }> {
  const m = await mineOrNull(sb, id, group);
  if (!m) return { ok: false, message: NOT_YOURS };
  const blocked = koko ? kokoCancelBlock(m.s) : null;
  if (blocked) return { ok: false, message: blocked };
  if (hasCardMoney(m.o)) return { ok: false, message: "Платена е с карта: отказът връща парите в Stripe, затова го прави само Давид." };
  // a mixed order whose OTHER parcel has left / been handed over / got its label: cancelling the whole order would annul or orphan a
  // parcel already on its way (review 04.12.2026) -> the owner decides
  if (m.s.mixed) {
    const { data: others } = await sb.from("order_shipments").select("id, status, handed_over_at, econt_label_status, tracking_number").eq("order_id", m.o.id).neq("id", m.s.id);
    const gone = ((others ?? []) as { status: string; handed_over_at: string | null; econt_label_status: string | null; tracking_number: string | null }[])
      .some((p) => p.status !== "pending" && p.status !== "cancelled" || !!p.handed_over_at || !!p.tracking_number);
    if (gone) return { ok: false, message: "Смесена поръчка: пратката на Коко вече е тръгнала. Отказ само от Давид." };
  }
  return { ok: true, orderId: m.o.id, ref: m.o.order_ref ?? `#${m.o.id}`, reason: noDeliveryReason(m.s) };
}
/** The reason in the order's history, next to the trigger's own "confirmed -> cancelled" row (both name who and when). */
export async function logShipCancel(sb: SupabaseClient, orderId: number, reason: string, who: ShipActor): Promise<void> {
  await log(sb, orderId, "отказ", `причина: ${reason} (${who.name})`, who);
}

/** Create the label of ONE parcel (the screen calls it one by one, to show "7 от 12…"). */
export async function shipCreate(sb: SupabaseClient, group: ShipGroup, id: number, who: ShipActor, retry = false, clientBuild?: string): Promise<{ ok: boolean; message: string }> {
  const m = await mineOrNull(sb, id, group);
  if (!m) return { ok: false, message: NOT_YOURS };
  if (labelMode() === "off") return { ok: false, message: plainError("изключени").text };
  const r = await createShipmentLabel(sb, id, { retryStale: retry, clientBuild });
  // the label trigger names an admin by uid; the partner has none, so his action gets its own row
  if (!who.uid) await log(sb, m.o.id, "товарителница", `${r.ok ? `създадена № ${r.shipmentNumber}` : "опит за създаване"}${partTag(m.s)} (${who.name})`, who);
  return r.ok ? { ok: true, message: `Създадена № ${r.shipmentNumber}` } : { ok: false, message: plainError(r.error).text };
}

/** "Анулирай товарителницата" (owner 08.12.2026: Коко / Деивид fix their parcels themselves - a wrong label is annulled IN ECONT from
 *  here, then "Създай" makes a new one or the number of one made in Econt's app is typed in). Refused once Econt has taken the parcel. */
export async function shipAnnul(sb: SupabaseClient, group: ShipGroup, id: number, who: ShipActor): Promise<{ ok: boolean; message: string }> {
  const m = await mineOrNull(sb, id, group);
  if (!m) return { ok: false, message: NOT_YOURS };
  if (m.s.econt_label_status !== "created" || !m.s.econt_shipment_number) return { ok: false, message: "Тази пратка няма товарителница за анулиране." };
  const num = m.s.econt_shipment_number;
  const r = await cancelShipmentLabel(sb, id);
  await log(sb, m.o.id, "товарителница", `${r.ok ? `анулирана № ${num}` : `опит за анулиране на № ${num}`}${partTag(m.s)} (${who.name})`, who);
  return r.ok ? { ok: true, message: `Товарителница ${num} е анулирана в Еконт. Натисни „Създай товарителница“ или въведи номера на новата ръчно.` } : { ok: false, message: r.message };
}

const normPhone = (p: string | null | undefined) => { let d = String(p ?? "").replace(/\D/g, ""); if (d.startsWith("359")) d = d.slice(3); if (d.startsWith("0")) d = d.slice(1); return d; };
const eur = (v: number) => `€${v.toFixed(2)}`;

/**
 * "Въведи номер на товарителница ръчно" (owner, 02.12.2026): the person made the waybill in Econt's app / site. The number is checked
 * in Econt (exists? cash on delivery? receiver?) and saved on THIS parcel; it moves to "Изпратени" once Econt accepts it.
 *  - paid by card: the waybill must collect 0, else it is refused outright (the customer would pay twice; no override).
 *  - amount differs / cannot be read, or another receiver's phone: NOT saved; the answer asks for an explicit "yes" (confirmed = true).
 *  - a number already on another parcel / order is refused.
 * Every save leaves a history row with the number, the amount, the receiver and whether a difference was accepted.
 */
export async function shipManualWaybill(sb: SupabaseClient, group: ShipGroup, id: number, typed: string, confirmed: boolean, who: ShipActor): Promise<ManualResult> {
  const m = await mineOrNull(sb, id, group);
  if (!m) return { ok: false, message: NOT_YOURS };
  const { s, o } = m;
  if (s.econt_label_status === "created" && s.econt_shipment_number) return { ok: false, message: `Пратката вече има товарителница № ${s.econt_shipment_number}.` };
  // a label being made right now (not the "Econt did not answer" case): wait, or two numbers would race for this parcel
  if (s.econt_label_status === "pending" && !/може вече да е създадена/.test(String(s.econt_label_error ?? ""))) return { ok: false, message: "Товарителницата се създава в момента. Изчакай малко." };
  const blocked = labelBlockReason({ ...o, items: s.items as Row["items"], cod_override: labelCodOf(s) });
  if (blocked && !plainError(blocked).manual) return { ok: false, message: plainError(blocked).text };
  const n = String(typed ?? "").replace(/\D/g, "");
  if (!/^\d{10,14}$/.test(n)) return { ok: false, message: "Номерът на товарителницата е от 10 до 14 цифри. Провери го." };
  // never one number on two parcels
  const used = await Promise.all([
    sb.from("order_shipments").select("id").neq("id", s.id).or(`econt_shipment_number.eq.${n},tracking_number.eq.${n}`).limit(1),
    sb.from("orders").select("id").neq("id", o.id).or(`econt_shipment_number.eq.${n},tracking_number.eq.${n}`).limit(1),
  ]);
  if (used.some((u) => (u.data ?? []).length > 0)) return { ok: false, message: `Товарителница № ${n} вече е на друга пратка. Провери номера.` };
  const w = await lookupWaybill(sb, s.id, n);
  if (!w.found) return { ok: false, message: w.message };

  const card = hasCardMoney(o);
  // the waybill collects the GOODS only (the receiver pays the delivery to Econt), as the panel's own labels (02.12.2026)
  const want = card ? 0 : labelCodOf(s);
  const who2 = [w.receiverName, w.receiverPhone].filter(Boolean).join(", ") || "—";
  if (card && (w.cod === null || w.cod > 0.01)) {
    return { ok: false, message: w.cod === null
      ? `СТОП: поръчката е платена с карта, а не мога да видя наложения платеж на № ${n} в Еконт. Не я записвам: обади се на Давид.`
      : `СТОП: поръчката е платена с карта, а товарителница № ${n} е с наложен платеж ${eur(w.cod)}. Анулирай я в Еконт и направи нова с наложен платеж 0.` };
  }
  const problems: string[] = [];
  if (w.cod === null) problems.push(`Не мога да видя наложения платеж на № ${n} в Еконт (трябва да е ${eur(want)}).`);
  else if (Math.abs(w.cod - want) > 0.01) problems.push(`Наложеният платеж в Еконт е ${eur(w.cod)}, а на пратката е ${eur(want)}.`);
  if (w.receiverPhone && normPhone(o.phone) && normPhone(w.receiverPhone) !== normPhone(o.phone)) problems.push(`Получателят в Еконт е ${who2}, а клиентът е ${String(o.name ?? "—")}, ${String(o.phone ?? "—")}.`);
  if (problems.length && !confirmed) return { ok: false, confirm: true, message: problems.join(" ") };

  if (!(await saveManualWaybill(sb, s.id, w))) return { ok: false, message: "Пратката е променена междувременно. Презареди." };
  const amount = w.cod === null ? "неизвестен" : eur(w.cod);
  await log(sb, o.id, "товарителница", `ръчно въведена № ${n}${partTag(s)}: НП ${amount}, получател ${who2}${problems.length ? ` · ПОТВЪРДЕНО ВЪПРЕКИ: ${problems.join(" ")}` : ""} (${who.name})`, who);
  return { ok: true, message: `Записана № ${n}: наложен платеж ${amount}, получател ${who2}. Занеси пратката в Еконт.` };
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
/**
 * Printing (owner, 02.12.2026, second round): a label counts as printed only AFTER its PDF came back. The screen asks for the link
 * (shipPrintLink: nothing is marked), fetches the PDF, then marks the parcels whose labels were in it (shipMarkPrinted) and opens it
 * in the same tab. A label that did not come back stays "за принтиране", red on its parcel with the reason, and "Принтирай всички"
 * takes it again. "🖨 Принтирай пак" on one parcel = the same link with that parcel only, at any time.
 */
const PDF_ROUTE = "/lr-panel-v8m3q/orders/labels-pdf";
export const labelsPdfUrl = (group: ShipGroup, ids: number[], base = PDF_ROUTE) => `${base}?g=${group}&ids=${ids.join(",")}`;

/** "Принтирай всички": the link to every created, not yet printed panel label of this person (nothing is marked here). */
export async function shipPrintLink(sb: SupabaseClient, group: ShipGroup): Promise<{ ok: boolean; message: string; url?: string; ids: number[] }> {
  const todo = (await myParcels(sb, group)).filter(({ s }) => s.econt_label_status === "created" && s.econt_label_pdf_url && !s.printed_at);
  if (!todo.length) return { ok: false, message: "Няма нови етикети за принтиране.", ids: [] };
  const ids = todo.map(({ s }) => s.id);
  return { ok: true, message: "", url: labelsPdfUrl(group, ids), ids };
}

/** "🖨 Принтирай пак": the link to ONE parcel's label (printed or not). */
export async function shipPrintOneLink(sb: SupabaseClient, group: ShipGroup, id: number): Promise<{ ok: boolean; message: string; url?: string; ids: number[] }> {
  const m = (await myParcels(sb, group)).find(({ s }) => s.id === id && s.econt_label_status === "created" && s.econt_label_pdf_url);
  if (!m) return { ok: false, message: "Тази пратка няма етикет от панела.", ids: [] };
  return { ok: true, message: "", url: labelsPdfUrl(group, [id]), ids: [id] };
}

/** After the PDF came back: these parcels (this person's, with a label) are printed; a history row each (only the first time). */
export async function shipMarkPrinted(sb: SupabaseClient, group: ShipGroup, ids: number[], who: ShipActor): Promise<{ ok: boolean; message: string }> {
  const want = new Set(ids);
  const todo = (await myParcels(sb, group)).filter(({ s }) => want.has(s.id) && s.econt_label_status === "created");
  const now = new Date().toISOString();
  await Promise.all(todo.map(async ({ s, o }) => {
    const { data } = await sb.from("order_shipments").update({ printed_at: now }).eq("id", s.id).is("printed_at", null).select("id");
    await log(sb, o.id, "печат", `${data?.length ? "етикет" : "етикет отново"} № ${s.econt_shipment_number}${partTag(s)} (${who.name})`, who);
  }));
  return { ok: true, message: "" };
}

/** Kept for the old /partner page (base64): marks printed only what came back in the merged PDF. */
export async function shipPrint(sb: SupabaseClient, group: ShipGroup, who: ShipActor): Promise<{ ok: boolean; message: string; pdfBase64?: string; links: { ref: string; url: string }[] }> {
  const todo = (await myParcels(sb, group)).filter(({ s }) => s.econt_label_status === "created" && s.econt_label_pdf_url && !s.printed_at);
  if (!todo.length) return { ok: false, message: "Няма нови етикети за принтиране.", links: [] };
  const rows = todo.map(({ s, o }) => ({ ...o, econt_label_pdf_url: s.econt_label_pdf_url, econt_shipment_number: s.econt_shipment_number }));
  const { pdf, failed } = await mergeLabelPdfs(rows);
  const failedSet = new Set<unknown>(failed);
  const okIds = todo.filter((_, i) => !failedSet.has(rows[i])).map(({ s }) => s.id);
  if (okIds.length) await shipMarkPrinted(sb, group, okIds, who);
  return { ok: !!pdf, message: pdf ? `${okIds.length} етикета в един файл.${failed.length ? ` ${failed.length} не се отвориха: натисни пак.` : ""}` : "Етикетите не се отвориха. Опитай пак.", pdfBase64: pdf ? Buffer.from(pdf).toString("base64") : undefined, links: [] };
}

/** The merged PDF of these parcels (printed or not), only those of this person's group that have a panel label. failed: parcel ids
 *  whose label did not come back, with the reason (the route sends them in a header and to the log). */
export async function shipLabelsPdf(sb: SupabaseClient, group: ShipGroup, ids: number[]): Promise<{ pdf: Uint8Array | null; failed: { id: number; number: string; reason: string }[]; included: number[] }> {
  const want = new Set(ids);
  const mine = (await myParcels(sb, group)).filter(({ s }) => want.has(s.id) && s.econt_label_status === "created" && s.econt_label_pdf_url);
  const rows = mine.map(({ s, o }) => ({ ...o, econt_label_pdf_url: s.econt_label_pdf_url, econt_shipment_number: s.econt_shipment_number }));
  const { pdf, failed, reasons } = await mergeLabelPdfs(rows);
  const bad = failed.map((r, k) => ({ id: mine[(rows as unknown[]).indexOf(r)].s.id, number: String(r.econt_shipment_number ?? ""), reason: reasons[k] ?? "" }));
  const badIds = new Set(bad.map((b) => b.id));
  return { pdf, failed: bad, included: mine.map(({ s }) => s.id).filter((id) => !badIds.has(id)) };
}

/** (no button calls it since 02.12.2026: Econt acceptance moves the parcel) "Пакетирано и предадено": every printed parcel of this person -> shipped (its waybill = tracking); the order follows when all are. */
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
