// "За пращане днес" (owner, 01.12.2026): the one simple screen of Коко (group 'main') and Деивид (group 'womens_jewelry').
// Server side only. Every function takes the group of the signed-in person from the SERVER (session / partner cookie), never from
// the browser, and re-checks each order against it: nobody can act on an order of the other group by sending its id.
// The browser itself still has no access to the orders table at all (RLS lockdown); this is the only door, and it is scoped here.
//
// Flow of one parcel:  потвърдена, без товарителница -> "Създай" -> създадена -> "Принтирай" (history row "печат")
//                      -> "Пакетирано и предадено" -> status 'shipped' with the waybill as tracking number -> off the list.
// Every action leaves a history row (order_status_log) naming the person; sender changes go to shipping_senders_log.

import type { SupabaseClient } from "@supabase/supabase-js";
import { createEcontLabel, labelMode, mergeLabelPdfs, readSender, type LabelRow } from "./econt-shipping";
import { labelBlockReason, senderGroupOf, isOfficeDelivery, NO_SENDER, type SenderGroup } from "./econt-shipping-core";
import { getOfficeList } from "./econt-offices";
import { isRoOrder } from "./market";

export type ShipGroup = Extract<SenderGroup, "main" | "womens_jewelry">;
/** Who acts: an admin (uid set: the DB triggers also name him) or the partner (no Supabase user: the email names him). */
export type ShipActor = { uid: string | null; email: string; name: string };

export type ShipRow = {
  id: number;
  ref: string;
  name: string;
  products: string[];
  place: string;            // "Еконт офис ..." or "до адрес: град, адрес"
  city: string | null;
  state: "none" | "pending" | "created" | "error";
  number: string | null;
  printed: boolean;
  error: string | null;     // plain Bulgarian, never Econt's technical text
  officePick: boolean;      // the customer's office was not recognised: offer the office list
};
export type ShipSender = { officeCode: string | null; officeName: string | null; name: string; phone: string; missing: boolean };

const SHIP_SELECT = "*";

type Row = LabelRow;

/** The one rule of "whose parcel is it": a confirmed Bulgarian order of THIS group (Romanian / international / fake never). */
export function isMine(o: Row, group: ShipGroup): boolean {
  return o.status === "confirmed" && !isRoOrder(o) && !o.is_international && !o.excluded_from_stock && senderGroupOf(o) === group;
}

/** Econt / system error -> one plain sentence for the person packing (no codes, no English). */
export function plainError(raw: string | null | undefined): { text: string; officePick: boolean } {
  const t = String(raw ?? "");
  if (/Офисът не е разпознат/i.test(t)) return { text: "Офисът на клиента не е разпознат. Избери го от списъка и натисни „Опитай пак“.", officePick: true };
  if (t.includes(NO_SENDER) || /подател/i.test(t)) return { text: "Липсва подател (име или телефон). Попълни ги и опитай пак.", officePick: false };
  if (/изключени/i.test(t)) return { text: "Създаването на товарителници още не е включено. Обади се на Давид.", officePick: false };
  if (/отказана|анулирана/i.test(t)) return { text: "Поръчката е отказана. Не я изпращай.", officePick: false };
  if (/карта|Stripe|плащане/i.test(t)) return { text: "Има проблем с плащането. Не изпращай, обади се на Давид.", officePick: false };
  if (/телефон/i.test(t)) return { text: "Телефонът на клиента е грешен. Обади се на Давид.", officePick: false };
  if (/адрес|град|населено|улица|пощенски/i.test(t)) return { text: "Адресът на клиента е непълен. Обади се на Давид.", officePick: false };
  if (/в момента се създава/i.test(t)) return { text: "Товарителницата се създава в момента. Изчакай малко.", officePick: false };
  if (/Списъкът с офиси/i.test(t)) return { text: "Еконт не отговаря. Опитай пак след минута.", officePick: false };
  return { text: "Еконт не прие товарителницата. Опитай пак, а ако пак не стане, обади се на Давид.", officePick: false };
}

const productLines = (o: Row): string[] =>
  (o.items ?? []).map((l) => {
    const q = Math.max(1, Number(l.quantity ?? l.qty ?? 1) || 1);
    const n = String(l.name ?? "продукт");
    return `${l.gift ? "подарък: " : ""}${q > 1 ? `${n} × ${q}` : n}`;
  });

function placeOf(o: Row): string {
  const addr = String(o.address ?? "").trim(), city = String(o.city ?? "").trim();
  if (isOfficeDelivery(o)) return `Офис: ${addr || city || "—"}`;
  return `Адрес: ${[city, addr].filter(Boolean).join(", ") || "—"}`;
}

/** "Printed": a history row "печат" written AFTER the label was made (an older print was of a label since re-made). */
async function printedIds(sb: SupabaseClient, rows: Row[]): Promise<Set<number>> {
  const made = rows.filter((o) => o.econt_label_status === "created");
  if (!made.length) return new Set();
  const { data } = await sb.from("order_status_log").select("order_id, changed_at").eq("old_status", "печат").in("order_id", made.map((o) => o.id));
  const out = new Set<number>();
  for (const o of made) {
    // (the label time comes from the app server, the print time from the database clock: a minute of slack for clock drift)
    const since = new Date(o.econt_label_created_at ?? 0).getTime() - 60_000;
    if ((data ?? []).some((r) => (r as { order_id: number }).order_id === o.id && new Date((r as { changed_at: string }).changed_at).getTime() >= since)) out.add(o.id);
  }
  return out;
}

async function myRows(sb: SupabaseClient, group: ShipGroup): Promise<Row[]> {
  const { data, error } = await sb.from("orders").select(SHIP_SELECT).eq("status", "confirmed").order("created_at", { ascending: true }).limit(500);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Row[]).filter((o) => isMine(o, group));
}

/** The list of the screen, oldest first. Only this group's parcels ever leave the server. */
export async function listShipToday(sb: SupabaseClient, group: ShipGroup): Promise<ShipRow[]> {
  const rows = await myRows(sb, group);
  const printed = await printedIds(sb, rows);
  return rows.map((o) => {
    const state = (["pending", "created", "error"].includes(String(o.econt_label_status)) ? o.econt_label_status : "none") as ShipRow["state"];
    // a block reason (unpaid card, no phone...) shows as an error before anyone presses anything
    const blocked = state === "none" ? labelBlockReason(o) : null;
    const err = state === "error" ? plainError(o.econt_label_error) : blocked ? plainError(blocked) : null;
    return {
      id: o.id, ref: o.order_ref ?? `#${o.id}`, name: String(o.name ?? "—"), products: productLines(o), place: placeOf(o), city: o.city ?? null,
      state: blocked ? "error" : state, number: state === "created" ? o.econt_shipment_number ?? null : null,
      printed: printed.has(o.id), error: err?.text ?? null, officePick: !!err?.officePick,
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

async function mineOrNull(sb: SupabaseClient, id: number, group: ShipGroup): Promise<Row | null> {
  const { data } = await sb.from("orders").select(SHIP_SELECT).eq("id", id).maybeSingle();
  return data && isMine(data as Row, group) ? (data as Row) : null;
}

const NOT_YOURS = "Тази пратка не е в твоя списък.";

/** Create the label of ONE parcel (the screen calls it one by one, to show "7 от 12…"). */
export async function shipCreate(sb: SupabaseClient, group: ShipGroup, id: number, who: ShipActor, retry = false): Promise<{ ok: boolean; message: string }> {
  const o = await mineOrNull(sb, id, group);
  if (!o) return { ok: false, message: NOT_YOURS };
  if (labelMode() === "off") return { ok: false, message: plainError("изключени").text };
  const r = await createEcontLabel(sb, id, { retryStale: retry });
  // the label trigger names an admin by uid; the partner has none, so his action gets its own row
  if (!who.uid) await log(sb, id, "товарителница", r.ok ? `създадена № ${r.shipmentNumber} (${who.name})` : `опит за създаване (${who.name})`, who);
  return r.ok ? { ok: true, message: `Създадена № ${r.shipmentNumber}` } : { ok: false, message: plainError(r.error).text };
}

/** Manual office pick (office not recognised) -> saved on the order, then the label is made again. */
export async function shipSetOffice(sb: SupabaseClient, group: ShipGroup, id: number, code: string, who: ShipActor): Promise<{ ok: boolean; message: string }> {
  const o = await mineOrNull(sb, id, group);
  if (!o) return { ok: false, message: NOT_YOURS };
  const list = await getOfficeList();
  const office = list?.offices.find((x) => x.c === String(code).trim());
  if (!office) return { ok: false, message: "Избери офис от списъка." };
  const { error } = await sb.from("orders").update({ econt_office_code: office.c }).eq("id", id);
  if (error) return { ok: false, message: "Не успях да запиша офиса. Опитай пак." };
  await log(sb, id, "офис", `избран ${office.n} (${office.c})`, who);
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

/** One merged PDF of every created, not yet printed label of the group; each one gets a "печат" row (= printed). */
export async function shipPrint(sb: SupabaseClient, group: ShipGroup, who: ShipActor): Promise<{ ok: boolean; message: string; pdfBase64?: string; links: { ref: string; url: string }[] }> {
  const rows = (await myRows(sb, group)).filter((o) => o.econt_label_status === "created" && o.econt_label_pdf_url);
  const printed = await printedIds(sb, rows);
  const todo = rows.filter((o) => !printed.has(o.id));
  if (!todo.length) return { ok: false, message: "Няма нови етикети за принтиране.", links: [] };
  const { pdf, failed } = await mergeLabelPdfs(todo);
  for (const o of todo) await log(sb, o.id, "печат", `${failed.includes(o) ? "етикет (отделен линк)" : "общ PDF"} № ${o.econt_shipment_number} (${who.name})`, who);
  const links = failed.map((o) => ({ ref: o.order_ref ?? `#${o.id}`, url: o.econt_label_pdf_url ?? "" })).filter((l) => l.url);
  return {
    ok: !!pdf || links.length > 0,
    message: pdf ? `${todo.length - failed.length} етикета в един файл.` : "Етикетите не можаха да се съберат в един файл: отвори ги един по един.",
    pdfBase64: pdf ? Buffer.from(pdf).toString("base64") : undefined,
    links,
  };
}

/** "Пакетирано и предадено": every printed parcel of the group -> shipped, with its waybill as the tracking number. */
export async function shipHandOver(sb: SupabaseClient, group: ShipGroup, ids: number[], who: ShipActor): Promise<{ ok: boolean; message: string; done: number }> {
  const rows = (await myRows(sb, group)).filter((o) => o.econt_label_status === "created" && o.econt_shipment_number);
  const printed = await printedIds(sb, rows);
  const want = new Set(ids);
  const todo = rows.filter((o) => printed.has(o.id) && want.has(o.id));
  let done = 0;
  for (const o of todo) {
    const num = String(o.econt_shipment_number);
    // conditional: an order cancelled meanwhile (status no longer 'confirmed') is never marked shipped
    const { data } = await sb.from("orders").update({ status: "shipped", tracking_number: num })
      .eq("id", o.id).eq("status", "confirmed").eq("econt_label_status", "created").select("id");
    if (data?.length) { done++; await log(sb, o.id, "предадено", `пакетирано и предадено на Еконт № ${num} (${who.name})`, who); }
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
  // only name + phone: the office and the Econt account stay as the owner set them. updated_by names the person (the trigger
  // replaces it with the admin's e-mail when there is one).
  const { data, error } = await sb.from("shipping_senders").update({ sender_name: n, sender_phone: p, updated_by: who.email }).eq("sender_group", group).select("sender_group");
  if (error || !data?.length) return { ok: false, message: "Не успях да запиша. Опитай пак." };
  return { ok: true, message: "Записано." };
}
