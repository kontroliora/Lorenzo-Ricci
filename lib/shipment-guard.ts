// "Пазач на пратките" (owner, 02.12.2026) - the PURE part: no server, Next or network imports, so the tests run it as is.
// It compares the waybills of our Econt account ("lr", last 14 days) with the orders and finds 10 kinds of problems.
// READ-ONLY by design: it never changes an order, a parcel or a waybill. The server part (lib/shipment-guard-server.ts) reads the data,
// asks Econt (20 numbers per call) and sends the owner ONE Telegram (only him: TELEGRAM_CHAT_ID); Коко and Деивид get nothing.
//
//  1 Грешен НП            waybill COD ≠ expected (parcel COD − its delivery fee) by more than €2            СПЕШНО
//  2 Карта с НП           paid card order, waybill COD > 0                                                   СПЕШНО
//  3 Отказана, но приета  cancelled / fake order whose waybill Econt has accepted                            СПЕШНО
//  4 Чужд телефон         waybill linked to an order but the receiver phone is someone else's
//  5 Двойна товарителница more waybills for one order than it has parcels (Econt app duplicates)
//  6 Без поръчка          waybill whose phone has no order in the panel
//  7 Изпратена, не приета order/parcel "shipped" 24 h+ ago but Econt never accepted the waybill
//  8 Без товарителница    confirmed (За изпълнение) 48 h+ ago, no waybill on any parcel
//  9 Половин смесена      mixed order: one parcel out, the other still without a waybill 48 h later
// 10 Минала покрай панела order still in "За обаждане" but Econt already accepted a waybill for it
// 11 Еконт спря приема   "Приемът е временно преустановен" for 24 h of automatic tries: Деивид calls the customer for an office (04.12.2026)
// 13 Без Преглед/Тест   a COD parcel still to send whose label has no "Преглед" + "Тест": a panel label made before they were sent
//                       (04.12.2026), or a waybill typed in by hand (made in Econt's app: we cannot read it back)       СПЕШНО

import { hasCardMoney, isCard } from "./payments";
import { orderGroups, splitOrder, type ShipGroupKey, type SplitOrder } from "./shipment-split";
import { labelCodOf, PREGLED_SINCE } from "./econt-shipping-core";
import { SUSPENDED_GAVE_UP } from "./econt-address";
import { pickupInfoOf, type PickupFacts } from "./partner/pickup";

export const GUARD_DAYS = 14;
export const COD_TOLERANCE = 2;
export const H = 3_600_000;
export const REMIND_MS = 24 * H;
export const URGENT_CHECKS = new Set([1, 2, 3, 13]);
/** Shown in the panel and given to staff as tasks, never sent to the owner's Telegram (owner, 04.12.2026). */
export const QUIET_CHECKS = new Set([12]);
/** Check 7 at a staff office: after this long with nothing of our account taken, suspect a send from a personal Econt profile. */
export const PERSONAL_SUSPECT_MS = 48 * H;
/** Expected COD (owner, 02.12.2026): a PANEL label made before 54521ea (02.12 08:37:39 UTC) = the full parcel amount incl. delivery;
 *  a panel label after it = amount − delivery; a waybill made by hand in the Econt app = either one (±€2). */
export const GOODS_ONLY_COD_SINCE = Date.parse("2026-12-02T08:37:39Z");
/** Made the old way on purpose (owner, 02.12.2026): never flagged for their COD. */
// 1051075256600 = LR-RVXAWYJJ €19 instead of €24: accepted by the owner 02.12.2026.
export const COD_EXCEPTIONS = new Set(["1055318748365", "1055318750818", "1055318751532", "1051075256600"]);
/** Our own phones (owner, 02.12.2026: 0883300067 = Деивид): a waybill to them is a return / internal parcel, never a problem. */
export const OWN_PHONES = new Set(["883300067"]);
export const OFFICE_OWNER: Record<string, Who> = { "1164": "Коко", "4640": "Деивид" };

export const CHECK_TITLE: Record<number, string> = {
  1: "Грешен наложен платеж", 2: "Платена с карта, но с наложен платеж", 3: "Отказана поръчка, но пратката е приета",
  4: "Товарителница с чужд телефон", 5: "Две товарителници за една поръчка", 6: "Товарителница без поръчка в панела",
  7: "Изпратена, но Еконт не я е приел", 8: "Потвърдена, но без товарителница", 9: "Смесена: едната пратка не е тръгнала",
  10: "Минала покрай панела (още в За обаждане)", 11: "Еконт спря приема за този адрес", 12: "Непотърсена в офиса на Еконт", 13: "Товарителница с наложен платеж без Преглед/Тест",
};

export type Who = "Коко" | "Деивид" | "Коко и Деивид" | "неясно";
const whoOfGroup = (g: ShipGroupKey | null | undefined): Who => (g === "partner" ? "Деивид" : g === "fulfillment" ? "Коко" : "неясно");
const whoOfGroups = (gs: ShipGroupKey[]): Who => {
  const s = new Set(gs);
  return s.size === 2 ? "Коко и Деивид" : s.size === 1 ? whoOfGroup([...s][0]) : "неясно";
};

export type GuardWaybill = {
  awb: string;            // digits only
  phone: string;          // receiver phone as Econt has it
  name: string | null;    // receiver name
  cod: number;            // cash on delivery on the waybill
  createdMs: number;
  statusText: string;     // getMyAWB "status"
};
/** getShipmentStatuses, per waybill. accepted = Econt physically took the parcel (sendTime). Missing = Econt did not answer: unknown. */
/** returned = on its way back / back with us: Econt then sets the COD to 0 (services "CD:0", getMyAWB cdAmount 0), so the money
 *  checks (1, 2) never read a returned waybill (first live run 02.12.2026: all 91 "€0 COD" alarms were returns). */
export type GuardStatus = { accepted: boolean; finished: boolean; returned?: boolean; senderOffice: string | null; text: string | null;
  /** at the customer's office, not collected (lib/partner/pickup.ts): the "Непотърсени" calls (check 12) */
  pickup?: PickupFacts | null };
export type GuardOrder = SplitOrder & {
  id: number; order_ref: string | null; name: string | null; phone: string | null; status: string;
  created_at: string; tracking_number?: string | null; econt_shipment_number?: string | null; shipped_at?: string | null;
  excluded_from_stock?: boolean | null; is_international?: boolean | null; paid_at?: string | null;
};
export type GuardParcel = {
  id?: number; order_id: number; ship_group: ShipGroupKey; status: string; mixed?: boolean | null;
  tracking_number?: string | null; econt_shipment_number?: string | null; econt_label_status?: string | null;
  cod_amount: number | string; shipping_amount?: number | string | null; shipped_at?: string | null;
  econt_label_pdf_url?: string | null;   // set only on a label the panel made (a typed-in hand-made one has none)
  econt_label_error?: string | null;     // why the panel's label failed (shown to staff in plain words)
  econt_label_created_at?: string | null;
};
export type GuardInput = {
  now: number;
  waybills: GuardWaybill[];
  statuses: Map<string, GuardStatus>;
  orders: GuardOrder[];
  parcels: GuardParcel[];
  confirmedAt: Map<number, number>;   // order id -> when it became "confirmed" (order_status_log)
};

export type Problem = {
  key: string;            // stable: the same problem keeps its key between runs
  check: number;          // 1..13
  urgent: boolean;
  sig: string;            // changes when the problem changes (-> notified again)
  orderId: number | null;
  ref: string | null;
  customer: string | null;
  who: Who;
  text: string;           // one sentence
  awb: string | null;
  /** A task for Коко / Деивид (owner, 03.12.2026): only what they can do themselves, in plain words. None = the owner's alone. */
  task?: StaffTask;
};
export type StaffPerson = "Коко" | "Деивид";
/** once: a phone call - "Направено" = "I called"; it never comes back as "not fixed" (the customer may still take days). */
export type StaffTask = { person: StaffPerson; text: string; urgent: boolean; once?: boolean;
  /** check 12: days until Econt sends the parcel back (0 = any moment); the task bar puts <= 1 day first (owner 05.12.2026) */
  returnsInDays?: number };
const staffOf = (w: Who): StaffPerson | null => (w === "Коко" || w === "Деивид" ? w : null);
/** Office 8020 (Еконт Бургас Роял) is neither Коко's nor Деивид's: those waybills stay with the owner (03.12.2026). */
const NOT_STAFF_OFFICE = new Set(["8020"]);
/** DD.MM in Sofia. */
export const dm = (at: number) => new Intl.DateTimeFormat("bg-BG", { timeZone: "Europe/Sofia", day: "2-digit", month: "2-digit" }).format(new Date(at)).replace(/[^\d.]/g, "").replace(/\.$/, "");
// Owner 08.12.2026: "давай им го на тях като задачи, аз само ще ги наблюдавам" - every problem they can fix (in the panel or in their
// Econt access) is THEIR task; a problem of both on a mixed order goes to Деивид (he calls and owns mixed orders). The owner keeps only
// what is nobody's (office 8020, an unknown office) and watches the rest (/pratki + the Telegram escalation).
const task = (w: Who, text: string, urgent: boolean): { task?: StaffTask } => {
  const person = w === "Коко и Деивид" ? "Деивид" : staffOf(w);
  return person ? { task: { person, text, urgent } } : {};
};
/** The label error in words staff understand. */
export function labelErrorTask(err: string): string {
  if (/временно преустановен/i.test(err)) return "Еконт не приема пратки за адреса на клиента. Звънни на клиента да избере офис на Еконт.";
  if (/друг куриер|спиди|speedy|box ?now/i.test(err)) return "Адресът е офис на друг куриер. Звънни на клиента, вземи офис на Еконт и натисни „Опитай пак“.";
  if (/не е разпознат|офис/i.test(err)) return "Офисът на Еконт не е разпознат. Избери офиса от списъка и натисни „Опитай пак“.";
  if (/телефон/i.test(err)) return "Липсва или е грешен телефонът. Звънни на клиента, поправи данните и натисни „Опитай пак“.";
  return "Товарителницата не се създаде. Провери адреса и телефона и натисни „Опитай пак“.";
}

export const digits = (s: unknown) => String(s ?? "").replace(/\D/g, "");
/** 9-digit core of a Bulgarian phone (drops +359 / 00359 / leading 0); other numbers stay as digits. */
export function phoneCore(p: unknown): string {
  let d = digits(p);
  if (d.startsWith("00359")) d = d.slice(5);
  else if (d.startsWith("359")) d = d.slice(3);
  if (d.startsWith("0")) d = d.slice(1);
  return d;
}
const eur = (n: number) => `€${(Math.round(n * 100) / 100).toFixed(2).replace(/\.00$/, "")}`;
const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN);
const annulled = (w: GuardWaybill) => /анулир|cancel/i.test(w.statusText);
const isDead = (o: GuardOrder) => o.status === "cancelled" || !!o.excluded_from_stock;
const deadWord = (o: GuardOrder) => (o.excluded_from_stock ? "фалшива" : "отказана");
/** Orders the guard looks at: ours, in Bulgaria, through Econt (CHRONOBG has its own account; international ships otherwise). */
export const guarded = (o: GuardOrder) => !o.is_international && (o.source_site ?? "lorenzo-ricci") !== "chronobg";

type Link = { order: GuardOrder; group: ShipGroupKey | null; parcel: GuardParcel | null };

export function findProblems(inp: GuardInput): Problem[] {
  const { now } = inp;
  const orders = inp.orders.filter(guarded);
  const byId = new Map(orders.map((o) => [o.id, o]));
  const parcelsOf = new Map<number, GuardParcel[]>();
  for (const p of inp.parcels) if (byId.has(p.order_id)) parcelsOf.set(p.order_id, [...(parcelsOf.get(p.order_id) ?? []), p]);

  // waybill number -> the order (and parcel) that carries it in the panel
  const link = new Map<string, Link>();
  for (const o of orders) {
    const gs = orderGroups(o);
    for (const n of [o.tracking_number, o.econt_shipment_number].map(digits).filter(Boolean)) {
      if (!link.has(n)) link.set(n, { order: o, group: gs.length === 1 ? gs[0] : null, parcel: null });
    }
  }
  for (const p of inp.parcels) {
    const o = byId.get(p.order_id);
    if (!o) continue;
    for (const n of [p.tracking_number, p.econt_shipment_number].map(digits).filter(Boolean)) link.set(n, { order: o, group: p.ship_group, parcel: p });
  }
  const byPhone = new Map<string, GuardOrder[]>();
  for (const o of orders) {
    const c = phoneCore(o.phone);
    if (c) byPhone.set(c, [...(byPhone.get(c) ?? []), o]);
  }

  const out: Problem[] = [];
  const add = (p: Omit<Problem, "urgent"> & { urgent?: boolean }) => out.push({ urgent: URGENT_CHECKS.has(p.check), ...p });
  const base = (o: GuardOrder | null) => ({ orderId: o?.id ?? null, ref: o?.order_ref ?? null, customer: o?.name ?? null });

  const waybills = inp.waybills.filter((w) => w.awb && !annulled(w) && !OWN_PHONES.has(phoneCore(w.phone)));
  const attributed = new Map<number, GuardWaybill[]>();   // order id -> every waybill that belongs to it (linked or by phone)
  const attribute = (o: GuardOrder, w: GuardWaybill) => attributed.set(o.id, [...(attributed.get(o.id) ?? []), w]);

  for (const w of waybills) {
    const st = inp.statuses.get(w.awb);
    const accepted = st?.accepted === true;
    const finished = st?.finished === true;
    const returned = st?.returned === true;
    const l = link.get(w.awb);
    if (l) {
      const o = l.order;
      attribute(o, w);
      const who = whoOfGroup(l.group ?? orderGroups(o)[0]);
      const keep = { ...base(o), who, awb: w.awb };
      const after = finished ? " (пратката вече е доставена/върната)" : "";
      // 2 / 1: the money on the waybill
      if (returned) { /* COD zeroed by Econt on the return: nothing to compare */ }
      else if (hasCardMoney(o) || isCard(o)) {
        if (w.cod > 0.01) add({ key: `2:${w.awb}`, check: 2, urgent: !finished, sig: String(w.cod), ...keep,
          text: `Поръчката е платена с карта, а товарителница ${w.awb} е с наложен платеж ${eur(w.cod)}${after}.`,
          ...(!finished && !NOT_STAFF_OFFICE.has(st?.senderOffice ?? "") ? task(who, accepted
            ? `Поръчката е платена с карта, а пратка ${w.awb} пътува с наложен платеж ${eur(w.cod)}. В Еконт: промяна на пратката → отпадане на наложения платеж.`
            : `Поръчката е платена с карта, а товарителница ${w.awb} е с наложен платеж ${eur(w.cod)}. Анулирай я в Еконт и направи нова без наложен платеж, после впиши новия номер в панела.`, true) : {}) });
      } else if (!COD_EXCEPTIONS.has(w.awb) && orderGroups(o).length === 1) {   // mixed: the SUM is checked below
        const part = l.parcel ?? (() => {
          const s = splitOrder(o).find((x) => x.group === (l.group ?? orderGroups(o)[0]));
          return s ? { cod_amount: s.cod, shipping_amount: s.shipping } : null;
        })();
        if (part) {
          const full = Number(part.cod_amount) || 0, goods = labelCodOf(part);
          // First live run (02.12.2026): the panel's own labels did not follow the before/after-54521ea rule either way (8fd4846
          // stopped them), so a strict rule raised ~50 "€109 instead of €104" alarms that are the delivery fee, not missing money.
          // Either amount is accepted (±€2); a real gap (no COD, half the money, a wrong product price) is still urgent.
          const allowed = [goods, full];
          // owner, 02.12.2026: orders from the free-delivery days (no fee on the order, up to 30.11) shipped €4-5 under the total
          // (the new −€5 applied by hand) are accepted
          if (!(Number(o.shipping_cost) > 0)) allowed.push(full - 4, full - 5);
          const expected = w.createdMs < GOODS_ONLY_COD_SINCE && !!l.parcel?.econt_label_pdf_url ? full : goods;
          // one parcel for several orders of the same customer (owner, 02.12.2026: LR-Q64RWSYN + LR-WKUXSLLE = €218): the sum of
          // that phone's live orders placed in the 7 days before the waybill counts too
          const same = (byPhone.get(phoneCore(o.phone)) ?? []).filter((x) => !isDead(x) && !hasCardMoney(x) && ms(x.created_at) <= w.createdMs + 24 * H && ms(x.created_at) >= w.createdMs - 7 * 24 * H);
          if (same.length > 1) {
            const sumTotal = same.reduce((a, x) => a + (Number(x.total) || 0), 0);
            allowed.push(sumTotal, sumTotal - same.reduce((a, x) => a + (Number(x.shipping_cost) || 0), 0));
          }
          if (Math.min(...allowed.map((a) => Math.abs(w.cod - a))) > COD_TOLERANCE)
            add({ key: `1:${w.awb}`, check: 1, urgent: !finished, sig: `${w.cod}/${expected}`, ...keep,
              text: `Товарителница ${w.awb} е с наложен платеж ${eur(w.cod)}, а трябва ${eur(expected)}${after}.`,
              // still with them (Econt has not taken it): they can redo the label; once it travels the money is the owner's call
              ...(!finished && !NOT_STAFF_OFFICE.has(st?.senderOffice ?? "") ? task(who, accepted
                ? `Пратка ${w.awb} пътува с наложен платеж ${eur(w.cod)}, а трябва ${eur(expected)}. В Еконт: промяна на пратката → промяна на наложения платеж на ${eur(expected)}.`
                : `Наложеният платеж на пратката е ${eur(w.cod)}, а трябва ${eur(expected)}. Направи товарителницата наново, преди да я дадеш в Еконт.`, true) : {}) });
        }
      }
      // 3: cancelled / fake but Econt took it
      if (isDead(o) && accepted)
        add({ key: `3:${w.awb}`, check: 3, urgent: !finished, sig: o.status, ...keep,
          text: `Поръчката е ${deadWord(o)}, но Еконт е приел пратката по товарителница ${w.awb}${after}.`,
          ...(!finished ? task(who, `Поръчката е ${deadWord(o)}, а пратка ${w.awb} е тръгнала. В Еконт поискай връщане на пратката към нас (или звънни на Еконт да я спрат).`, true) : {}) });
      // 4: someone else's phone
      const wp = phoneCore(w.phone), op = phoneCore(o.phone);
      if (wp && op && wp !== op && !oneTypo(wp, op))
        add({ key: `4:${w.awb}`, check: 4, sig: `${wp}/${op}`, ...keep,
          text: `Товарителница ${w.awb} е към телефон ${w.phone}${w.name ? ` (${w.name})` : ""}, а поръчката е с ${o.phone}: вероятно е закачена към грешна поръчка.`,
          ...task(who, `Товарителница ${w.awb} е към телефон ${w.phone}, а поръчката е с ${o.phone}. Провери дали номерът е на тази поръчка; ако е закачен грешно, поправи го в панела.`, false) });
      // 10: a linked waybill accepted while the order still waits for the call
      if (o.status === "new" && accepted)
        add({ key: `10:${o.id}`, check: 10, sig: w.awb, ...base(o), who: whoOfCaller(o), awb: w.awb,
          text: `Поръчката е още в „За обаждане“, а Еконт вече е приел товарителница ${w.awb}.`,
          ...task(whoOfCaller(o), `Поръчката още чака обаждане, а пратката вече е тръгнала. Потвърди поръчката в панела.`, false) });
      // 12: "Непотърсени" (owner, 04.12.2026): waiting at the customer's Econt office -> a call on day 3 and again on day 5 (two tasks,
      // two keys), for whoever ships that parcel. Not sent to the owner's Telegram (QUIET_CHECKS): the panel tab + the tasks.
      const pk = !returned ? pickupInfoOf(st?.pickup ?? null, now) : null;
      if (pk) {
        const stage = pk.day >= 5 ? 5 : 3;
        const parcelWho = whoOfGroup(l.group ?? orderGroups(o)[0]);
        const back = pk.returnsInDays > 0 ? ` След около ${pk.returnsInDays} ${pk.returnsInDays === 1 ? "ден" : "дни"} се връща.` : " Всеки момент се връща.";
        add({ key: `12:${w.awb}:${stage}`, check: 12, sig: "", ...base(o), who: parcelWho, awb: w.awb,
          text: `Пратката (${w.awb}) чака в ${pk.office} от ${pk.day} ${pk.day === 1 ? "ден" : "дни"}, не е потърсена.`,
          // a call does not depend on who handed the parcel in: also a parcel sent from office 8020 goes to whoever's product it is
          ...(staffOf(parcelWho) ? { task: { person: staffOf(parcelWho)!, once: true, urgent: stage === 5, returnsInDays: pk.returnsInDays,
            text: stage === 5 ? `Второ обаждане: пратката чака в ${pk.office} от ${pk.day} дни.${back} Звънни пак да я вземе.`
              : `Звънни на клиента: пратката го чака в ${pk.office} от ${pk.day} дни. Да я вземе.${back}` } } : {}) });
      }
      continue;
    }
    // not in the panel: find the customer's order by phone (made in the Econt app, number not typed in)
    const cands = (byPhone.get(phoneCore(w.phone)) ?? []).filter((o) => {
      const c = ms(o.created_at);
      return c >= w.createdMs - 30 * 24 * H && c <= w.createdMs + 24 * H;
    }).sort((a, b) => ms(b.created_at) - ms(a.created_at));
    if (!cands.length) {
      const who = OFFICE_OWNER[st?.senderOffice ?? ""] ?? "неясно";
      add({ key: `6:${w.awb}`, check: 6, sig: "", orderId: null, ref: null, customer: w.name, who, awb: w.awb,
        text: `Товарителница ${w.awb} (${w.phone || "без телефон"}, ${eur(w.cod)}) няма поръчка в панела.`,
        ...task(who, `Товарителница ${w.awb} (${w.phone || "без телефон"}, ${eur(w.cod)}) е направена в Еконт, но я няма в панела. Намери поръчката и впиши номера ръчно; ако товарителницата е грешна, анулирай я в Еконт.`, false) });
      continue;
    }
    const live = cands.filter((o) => !isDead(o));
    if (!live.length) {
      const o = cands[0];
      attribute(o, w);
      if (accepted) add({ key: `3:${w.awb}`, check: 3, urgent: !finished, sig: o.status, ...base(o), who: whoOfGroups(orderGroups(o)), awb: w.awb,
        text: `Поръчката е ${deadWord(o)}, но Еконт е приел пратка към същия клиент (товарителница ${w.awb}, направена извън панела).`,
        ...task(whoOfGroups(orderGroups(o)), `Поръчката е ${deadWord(o)}, а пратка ${w.awb} към клиента е тръгнала. В Еконт поискай връщане на пратката към нас (или звънни на Еконт да я спрат).`, true) });
      continue;
    }
    const o = live[0];
    attribute(o, w);
    if (o.status === "new" && accepted && w.createdMs >= ms(o.created_at) - 12 * H)
      add({ key: `10:${o.id}`, check: 10, sig: w.awb, ...base(o), who: whoOfCaller(o), awb: w.awb,
        text: `Поръчката е още в „За обаждане“, а Еконт вече е приел пратка към клиента (товарителница ${w.awb}, направена извън панела).`,
        ...task(whoOfCaller(o), `Поръчката още чака обаждане, а пратката вече е тръгнала. Потвърди поръчката и впиши товарителница ${w.awb}.`, false) });
  }

  // 1 for MIXED orders (owner, 02.12.2026): the SUM of the parcels' COD must match the order (total, or total − delivery, ±€2), never
  // each parcel alone (Коко's smaller COD is right when Деивид's part travels separately). Checked once both waybills exist; a missing
  // second parcel is check 9 (48 h after the first).
  for (const [id, ws] of attributed) {
    const o = byId.get(id)!;
    if (isDead(o) || orderGroups(o).length !== 2 || hasCardMoney(o) || isCard(o)) continue;
    const uniq = [...new Map(ws.map((w) => [w.awb, w])).values()];
    if (uniq.length !== 2 || uniq.some((w) => COD_EXCEPTIONS.has(w.awb) || inp.statuses.get(w.awb)?.returned === true)) continue;
    const sum = Math.round(uniq.reduce((a, w) => a + w.cod, 0) * 100) / 100;
    const total = Number(o.total) || 0, goods = Math.max(0, total - (Number(o.shipping_cost) || 0));
    if (Math.min(Math.abs(sum - total), Math.abs(sum - goods)) <= COD_TOLERANCE) continue;
    // free-delivery order (no fee, up to 01.12): each part €4-5 under is accepted (owner, 02.12.2026) -> the sum €8-10 under
    if (!(Number(o.shipping_cost) > 0) && total - sum >= 7 && total - sum <= 11) continue;
    const finished = uniq.every((w) => inp.statuses.get(w.awb)?.finished === true);
    const nums = uniq.map((w) => w.awb).sort();
    add({ key: `1:o:${id}`, check: 1, urgent: !finished, sig: `${nums.join(",")}/${sum}`, ...base(o), who: "Коко и Деивид", awb: nums[0],
      text: `Смесена поръчка: двете товарителници (${uniq.map((w) => `${w.awb} ${eur(w.cod)}`).join(", ")}) събират ${eur(sum)}, а трябва ${eur(goods)}${goods !== total ? ` (или ${eur(total)})` : ""}${finished ? " (пратките вече са доставени/върнати)" : ""}.`,
      ...(!finished ? task("Коко и Деивид", `Смесена поръчка: двете товарителници (${nums.join(", ")}) събират ${eur(sum)}, а трябва ${eur(goods)}. Поправи наложения платеж в Еконт (промяна на пратката → промяна на наложения платеж).`, true) : {}) });
  }

  // A deliberate split (owner, 02.12.2026, LR-F87LV59H: two watches to two offices, €100 + €98 = €198): when the order's live
  // (not returned) waybills add up to its total (or total − delivery, ±€2), they are one order sent in parts: no duplicate, no COD alarm.
  const splitOk = new Set<number>();
  for (const [id, ws] of attributed) {
    const o = byId.get(id)!;
    const uniq = [...new Map(ws.map((w) => [w.awb, w])).values()].filter((w) => inp.statuses.get(w.awb)?.returned !== true);
    if (uniq.length < 2 || hasCardMoney(o) || isCard(o)) continue;
    const sum = uniq.reduce((a, w) => a + w.cod, 0);
    const total = Number(o.total) || 0, goods = Math.max(0, total - (Number(o.shipping_cost) || 0));
    if (Math.min(Math.abs(sum - total), Math.abs(sum - goods)) <= COD_TOLERANCE) splitOk.add(id);
  }
  for (let i = out.length - 1; i >= 0; i--) if (out[i].check === 1 && out[i].orderId != null && splitOk.has(out[i].orderId!) && !out[i].key.startsWith("1:o:")) out.splice(i, 1);

  // 5: more waybills than parcels
  for (const [id, ws] of attributed) {
    const o = byId.get(id)!;
    if (isDead(o) || splitOk.has(id)) continue;
    const uniq = [...new Map(ws.map((w) => [w.awb, w])).values()];
    const expected = orderGroups(o).length;
    if (uniq.length > expected) {
      const nums = uniq.map((w) => w.awb).sort();
      // two parcels really travelling to the customer: they may pay twice -> a call (urgent); a label never handed over is the owner's
      // (one already delivered + one still at the office counts too: picking the second one up means paying twice)
      const took = uniq.filter((w) => { const x = inp.statuses.get(w.awb); return x?.accepted === true && !x.returned; });
      const live = took.some((w) => !inp.statuses.get(w.awb)?.finished) ? took.map((w) => w.awb).sort() : [];
      add({ key: `5:${id}`, check: 5, sig: nums.join(","), ...base(o), who: whoOfGroups(orderGroups(o)), awb: nums[0],
        text: `${uniq.length} товарителници (${nums.join(", ")}) за поръчка с ${expected === 1 ? "една пратка" : "две пратки"}: вероятно дубликат от приложението на Еконт.`,
        ...(live.length >= 2 && expected === 1 ? task(whoOfGroups(orderGroups(o)), `Звънни на клиента: към него пътуват две пратки (${live.join(" и ")}). Да вземе само едната, а другата да откаже.`, true) : {}) });
    }
  }

  const waybillAt = new Map(inp.waybills.filter((w) => w.createdMs > 0).map((w) => [w.awb, w.createdMs]));
  // 7 / 8 / 9: orders and parcels that are stuck
  for (const o of orders) {
    const ps = (parcelsOf.get(o.id) ?? []).filter((p) => p.status !== "cancelled");
    const gs = orderGroups(o);
    const numOf = (p: GuardParcel | null) => digits(p?.tracking_number) || digits(p?.econt_shipment_number);
    const hint = () => {
      const w = (attributed.get(o.id) ?? []).find((x) => !link.has(x.awb));
      return w ? ` В Еконт има товарителница ${w.awb} по телефона, но не е въведена в панела.` : "";
    };

    // 7: shipped but Econt never took it
    const shipped: { awb: string; at: number; group: ShipGroupKey | null; labelOnly?: boolean }[] = [];
    if (ps.length) for (const p of ps) {
      if (p.status === "shipped" && numOf(p)) shipped.push({ awb: numOf(p), at: ms(p.shipped_at ?? o.shipped_at), group: p.ship_group });
      // still "За изпълнение" with a label (panel-made, typed in, or found by phone since 05.12.2026): only the 48 h suspicion below
      else if (o.status === "confirmed" && p.status === "pending" && p.econt_label_status === "created" && numOf(p))
        shipped.push({ awb: numOf(p), at: ms(p.econt_label_created_at), group: p.ship_group, labelOnly: true });
    }
    else if (o.status === "shipped" && digits(o.tracking_number)) shipped.push({ awb: digits(o.tracking_number), at: ms(o.shipped_at), group: gs.length === 1 ? gs[0] : null });
    for (const s of shipped) {
      const st = inp.statuses.get(s.awb);
      // the earliest known moment: the parcel's / order's shipped_at (45 shipped orders have none; parcel rows were backfilled
      // on 01.12) or when the waybill was made in Econt
      const made = waybillAt.get(s.awb);
      const at = Math.min(...[s.at, ms(o.shipped_at), made ?? NaN].filter(Number.isFinite));
      if (!st || st.accepted || !Number.isFinite(at) || now - at < 24 * H) continue;
      // Suspected personal send (owner, 05.12.2026): a Коко / Деивид label Econt has not taken for 48 h and NO other waybill of
      // our account to this customer was taken -> the parcel may have gone from Коко's / Деивид's own Econt profile (or at the
      // counter in their name): then the COD goes to them. Urgent = the owner's Telegram at once (again after 24 h if still so).
      const staffOffice = !NOT_STAFF_OFFICE.has(st.senderOffice ?? "");
      const otherTaken = (attributed.get(o.id) ?? []).some((x) => x.awb !== s.awb && inp.statuses.get(x.awb)?.accepted);
      const personal = staffOffice && !otherTaken && now - at >= PERSONAL_SUSPECT_MS;
      if (s.labelOnly && !personal) continue;
      add({ key: `7:${s.awb}`, check: 7, sig: personal ? "personal" : "", ...base(o), who: whoOfGroup(s.group), awb: s.awb,
          ...(personal ? { urgent: true } : {}),
          text: (s.labelOnly ? `Етикетът ${s.awb} е направен преди ${Math.floor((now - at) / H)} ч, но Еконт още не е приел пратката.`
            : `Поръчката е „Изпратена“ (товарителница ${s.awb}, от преди ${Math.floor((now - at) / H)} ч), но Еконт още не я е приел.`)
            + (personal ? ` Съмнение: на нашия акаунт няма друга тръгнала пратка към този клиент. Може да е пратена от личния профил на ${whoOfGroup(s.group)} (тогава наложеният платеж отива при него) или пакетът още стои при него.` : ""),
          ...(!NOT_STAFF_OFFICE.has(st.senderOffice ?? "") ? task(whoOfGroup(s.group), `Занеси пратката в Еконт. Товарителницата е от ${dm(at)}.`, true) : {}) });
    }

    // a fake order is not to be sent (owner's mark): no "no waybill yet" for it; if one went out anyway, check 3 says so
    if (o.status !== "confirmed" || isDead(o)) continue;
    // 13: COD parcel still here whose label has no Преглед / Тест (owner 04.12.2026): an old panel label (the cron re-makes those; this
    //     fires only if that failed) or one typed in by hand (made in Econt's app; Econt gives no way to read the setting back)
    if (!hasCardMoney(o)) for (const p of ps) {
      if (p.status !== "pending" || p.econt_label_status !== "created" || !numOf(p) || (Number(p.cod_amount) || 0) <= 0) continue;
      const made = ms(p.econt_label_created_at);
      const handMade = !p.econt_label_pdf_url;
      if (!handMade && !(made < PREGLED_SINCE)) continue;
      const who = whoOfGroup(p.ship_group);
      add({ key: `13:${numOf(p)}`, check: 13, sig: "", ...base(o), who, awb: numOf(p), urgent: true,
        text: handMade ? `Товарителница ${numOf(p)} е въведена на ръка (направена в Еконт): не знаем дали е с „Преглед“ и „Тест“.` : `Товарителница ${numOf(p)} е без „Преглед“ и „Тест“ (направена преди 04.12).`,
        ...task(who, handMade ? `Провери в Еконт, че товарителница ${numOf(p)} е с „Преглед“ и „Тест“. Ако не е: анулирай я и направи нова с тях.` : `Не изпращай пратката с етикет ${numOf(p)}: кажи на Давид (трябва нов етикет с „Преглед“ и „Тест“).`, true) });
    }
    // 11: Econt has not taken parcels for this address for 24 h of tries: only another office helps -> Деивид calls (owner, 04.12.2026)
    for (const p of ps) {
      if (p.status !== "pending" || !String(p.econt_label_error ?? "").includes(SUSPENDED_GAVE_UP)) continue;
      add({ key: `11:${o.id}:${p.ship_group}`, check: 11, sig: "", ...base(o), who: "Деивид", awb: null,
        text: `Еконт 24 ч не приема пратки за адреса на клиента: ${String(p.econt_label_error).split(":").slice(1, 2).join("").trim() || "приемът е спрян"}.`,
        ...task("Деивид", "Звънни на клиента да избере офис на Еконт. Смени доставката на офис („✎ Редактирай данни“) и натисни „Опитай пак“.", true) });
    }
    const since = inp.confirmedAt.get(o.id) ?? (ms(o.paid_at) || ms(o.created_at));
    // which groups still have no waybill
    const has = (g: ShipGroupKey) => {
      const p = ps.find((x) => x.ship_group === g);
      if (p) return !!numOf(p);
      return gs.length === 1 && !!(digits(o.tracking_number) || digits(o.econt_shipment_number));
    };
    const missing = gs.filter((g) => !has(g));
    if (!missing.length) continue;
    if (missing.length === gs.length) {
      if (now - since >= 48 * H) {
        const found = (attributed.get(o.id) ?? []).find((x) => !link.has(x.awb));
        const err = ps.find((x) => missing.includes(x.ship_group) && x.econt_label_error)?.econt_label_error ?? null;
        const todo = found ? `В Еконт вече има товарителница ${found.awb} към този клиент. Впиши номера в поръчката.`
          : err ? labelErrorTask(err) : `Изпрати поръчката. Потвърдена е на ${dm(since)}, а още няма товарителница.`;
        add({ key: `8:${o.id}`, check: 8, sig: hint() ? "hint" : "", ...base(o), who: whoOfGroups(missing), awb: null,
          text: `Потвърдена е преди ${Math.floor((now - since) / H)} ч, а още няма товарителница.${hint()}`, ...task(whoOfGroups(missing), todo, true) });
      }
      continue;
    }
    // 9: mixed, one parcel out
    const out1 = ps.find((p) => !missing.includes(p.ship_group) && numOf(p));
    const outAt = ms(out1?.shipped_at) || since;
    if (now - outAt >= 48 * H)
      add({ key: `9:${o.id}`, check: 9, sig: missing.join(","), ...base(o), who: whoOfGroups(missing), awb: out1 ? numOf(out1) : null,
        text: `Смесена поръчка: пратката на ${whoOfGroups(gs.filter((g) => !missing.includes(g)))} е тръгнала, а тази на ${whoOfGroups(missing)} още няма товарителница (${Math.floor((now - outAt) / H)} ч).`,
        ...task(whoOfGroups(missing), `Изпрати твоята част от поръчката. Другата част тръгна на ${dm(outAt)}.`, true) });
  }

  // one problem per key (a waybill can reach the same check twice through the phone and the link)
  return [...new Map(out.map((p) => [p.key, p])).values()].sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.check - b.check);
}

/** One digit typed extra / missing / wrong (LR-58UD2FK3: 08886745050 vs 0886745050): the same phone, not someone else's. */
export function oneTypo(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, diff = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++diff > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return diff + (a.length - i) + (b.length - j) <= 1;
}

/** Who calls the order (lib/staff-scope.ts orderInScope, 02.12.2026): Деивид for any new-collection line, mixed included; else Коко. */
function whoOfCaller(o: GuardOrder): Who {
  return orderGroups(o).includes("partner") ? "Деивид" : "Коко";
}

// ── What to send, and when ───────────────────────────────────────────────────

export type GuardState = { sig: string; resolved: boolean; lastSentMs: number | null; firstSeenMs: number; problem: Problem };
export type GuardPlan = {
  urgent: Problem[];      // send now
  digest: Problem[];      // send now as the 09:00 / 18:00 summary (empty outside those runs)
  state: Map<string, GuardState>;   // the state to store after a successful send (problems that went away are not in it)
  visible: Problem[];     // the panel's list: every open problem not marked "Решено"
};

/**
 * Send once; again only when it changed or 24 h later if still open. "Решено" hides a problem until it changes.
 * Urgent (1-3) go out on any run; the rest wait for the summary runs (digestRun).
 */
export function planNotifications(problems: Problem[], prev: Map<string, GuardState>, now: number, digestRun: boolean): GuardPlan {
  const state = new Map<string, GuardState>();
  const urgent: Problem[] = [], digest: Problem[] = [], visible: Problem[] = [];
  for (const p of problems) {
    const b = prev.get(p.key);
    const changed = !!b && b.sig !== p.sig;
    const resolved = !!b?.resolved && !changed;
    const s: GuardState = { sig: p.sig, resolved, lastSentMs: b?.lastSentMs ?? null, firstSeenMs: b?.firstSeenMs ?? now, problem: p };
    state.set(p.key, s);
    if (resolved) continue;
    visible.push(p);
    if (QUIET_CHECKS.has(p.check)) continue;   // panel + staff tasks only
    const due = s.lastSentMs == null || changed || now - s.lastSentMs >= REMIND_MS - 5 * 60_000;
    if (!due) continue;
    if (p.urgent) urgent.push(p);
    else if (digestRun) digest.push(p);
  }
  return { urgent, digest, state, visible };
}

// ── Telegram text ────────────────────────────────────────────────────────────

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export const orderLink = (site: string, ref: string | null) => (ref ? `${site}/lr-panel-v8m3q/orders?order=${encodeURIComponent(ref)}` : `${site}/lr-panel-v8m3q/pratki`);

export function itemText(p: Problem, site: string): string {
  const head = `${p.urgent ? "🔴" : "🟡"} <b>${esc(p.ref ?? "без поръчка")}</b>${p.customer ? ` · ${esc(p.customer)}` : ""}`;
  return `${head}\n${esc(CHECK_TITLE[p.check])}: ${esc(p.text)}\nОтговаря: <b>${esc(p.who)}</b> · <a href="${orderLink(site, p.ref)}">отвори</a>`;
}

/** Messages of at most ~3800 characters (Telegram cuts at 4096); at most `maxMessages`, the rest is counted and left to the panel. */
export function buildMessages(urgent: Problem[], digest: Problem[], site: string, maxMessages = 4): string[] {
  const blocks: { title: string; items: Problem[] }[] = [];
  if (urgent.length) blocks.push({ title: `🚨 <b>Пазач на пратките: СПЕШНО (${urgent.length})</b>`, items: urgent });
  if (digest.length) blocks.push({ title: `📋 <b>Пазач на пратките: обобщение (${digest.length})</b>`, items: digest });
  const msgs: string[] = [];
  let cur = "", left = 0;
  const total = urgent.length + digest.length;
  let sent = 0;
  outer: for (const b of blocks) {
    let titled = false;
    for (const p of b.items) {
      const piece = `${titled ? "" : (cur ? "\n\n" : "") + b.title + "\n"}\n${itemText(p, site)}\n`;
      if (cur && cur.length + piece.length > 3800) {
        if (msgs.length + 1 >= maxMessages) { left = total - sent; break outer; }
        msgs.push(cur.trim());
        cur = `${b.title} (продълж.)\n`;
      }
      cur += piece; titled = true; sent++;
    }
  }
  if (left) cur += `\n…и още ${left}: ${site}/lr-panel-v8m3q/pratki`;
  if (cur.trim()) msgs.push(cur.trim());
  return msgs;
}

/** Sofia hour (0-23) of an instant. */
export function sofiaHour(at: number): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Sofia", hour: "2-digit", hourCycle: "h23" }).format(new Date(at)));
}
export const inHours = (at: number) => { const h = sofiaHour(at); return h >= 8 && h <= 20; };
export const isDigestHour = (at: number) => [9, 18].includes(sofiaHour(at));
