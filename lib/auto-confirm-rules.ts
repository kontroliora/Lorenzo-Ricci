// Авто-потвърждение (owner, 07.12.2026) - the PURE half: the conditions, the reasons and the badge. No database, no network, safe in the
// browser. The server half (check at the new order, the 5-minute cron, "Спри авто") is lib/auto-confirm.ts.
import { normPhone } from "./customer-risk-shared";

/** OFF (owner 07.12.2026 evening): every order is confirmed BY HAND ("Потвърди" in the panel) - Деивид: many customers refuse on the
 *  phone, every one is called. Nekorekten.com is still asked, but only as information on the card (the pill with the reports);
 *  nothing is confirmed automatically. true brings the automatic confirmation back as it was. */
export const AUTO_CONFIRM_ON = false;

/** Orders created before this moment are never evaluated: they stay "за обаждане" as before ("Стара – ръчно"). */
export const DEFAULT_AUTO_CONFIRM_START = "2026-12-07T00:00:00+02:00";
export const DEFAULT_AUTO_CONFIRM_MAX_EUR = 200;
export const DEFAULT_AUTO_CONFIRM_DELAY_MIN = 0;   // owner 07.12.2026: "веднага" (was 60)
/** A new order whose Nekorekten check has not answered for this long goes to the manual list ("проверката не мина"). */
export const CHECK_GIVE_UP_MIN = 30;

export type AutoState = "checking" | "pending" | "skipped" | "stopped" | "done" | "manual";   // manual = auto OFF, only checked

/** Bulgarian mobile: +359 8x/9x + 7 digits (written as 08x/09x... or +359...). */
export function isBgMobile(phone: unknown): boolean {
  return /^\+359[89]\d{8}$/.test(normPhone(phone) ?? "");
}

const JUNK = new Set(["asd", "asdf", "asdfg", "qwe", "qwer", "qwert", "qwerty", "test", "tests", "тест", "testov", "тестов", "aaa", "ааа", "xxx", "ххх", "abc", "абв", "zzz", "nqma", "няма", "name", "име", "ime", "fake", "фалшив"]);

/** At least two words of 2+ letters each; no junk ("asd", "test", "qwe", only digits, "ааа"). */
export function nameLooksReal(name: unknown): boolean {
  const s = String(name ?? "").trim();
  if (!s || /\d/.test(s)) return false;
  const words = s.split(/\s+/).filter(Boolean);
  if (words.length < 2) return false;
  return words.every((w) => {
    const letters = w.replace(/[^\p{L}]/gu, "");
    if (letters.length < 2 || letters.length < w.replace(/[-'’.]/g, "").length) return false;   // only letters (and - ' .)
    const low = letters.toLowerCase();
    if (JUNK.has(low)) return false;
    if (/^(.)\1+$/u.test(low)) return false;   // "ааа", "xx"
    return true;
  });
}

export type DeliveryLike = { econt_office_code?: string | null; shipping_method?: string | null; address?: string | null; city?: string | null };

/** An Econt office / Еконтомат chosen (its code), or a full address (city + street of 8+ characters). */
export function hasDelivery(o: DeliveryLike): boolean {
  if (String(o.econt_office_code ?? "").trim()) return true;
  const toAddress = /адрес/i.test(String(o.shipping_method ?? ""));
  const a = String(o.address ?? "").trim();
  // a real street address: no e-mail / link in it (07.12.2026: "name@abv.bg" in the address field), letters AND a number or a
  // street / quarter / block word ("ул. Рибарска 51", "ж.к. Младост бл. 12", "кв. Изток")
  const looksLikeAddress = a.length >= 8 && !/@|https?:|www\./i.test(a) && /\p{L}{2,}/u.test(a)
    && (/\d/.test(a) || /(^|[\s.,])(ул|улица|бул|кв|ж\.?\s?к|бл|блок|вх|ап|местност|м-ст|махала|с\.)/i.test(a));
  return toAddress && String(o.city ?? "").trim().length >= 2 && looksLikeAddress;
}

export type AutoInput = {
  checkOk: boolean;            // Nekorekten answered
  reports: number | null;      // its number of reports
  ownIncidents: number;        // our непотърсени / отказани / върнати parcels of this phone
  manualFlag: boolean;         // marked НЕКОРЕКТЕН by hand
  phone: unknown; name: unknown; total: number;
  delivery: DeliveryLike;
  otherOrders24h: number;      // other orders from the same phone OR e-mail within 24 h (before or after this one)
  callAttempts: number;        // somebody already called it ("не вдига")
  maxEur: number;
};

/** The FIRST reason that keeps the order manual, or null = may be confirmed automatically. The words are what the panel shows. */
export function autoSkipReason(i: AutoInput): string | null {
  if (!i.checkOk) return "проверката не мина";
  if ((i.reports ?? 0) > 0) return `Nekorekten.com: ${i.reports} ${i.reports === 1 ? "сигнал" : "сигнала"}`;
  if (i.ownIncidents > 0) return `наша непотърсена/отказана пратка (${i.ownIncidents})`;
  if (i.manualFlag) return "маркиран като некоректен";
  if (!isBgMobile(i.phone)) return "телефонът не е български мобилен";
  if (!hasDelivery(i.delivery)) return "няма офис на Еконт или пълен адрес";
  if (!nameLooksReal(i.name)) return "името изглежда непълно или невалидно";
  if (i.otherOrders24h > 0) return "има друга поръчка от същия клиент за 24 ч";
  if (!(i.total <= i.maxEur)) return `сумата е над €${i.maxEur}`;
  if (i.callAttempts > 0) return "вече е звънено";
  return null;
}

export type AutoOrderLike = {
  status: string; created_at: string;
  auto_confirm_state?: string | null; auto_confirm_at?: string | null; auto_confirm_skip_reason?: string | null;
  risk_reports_count?: number | null;
};

export type AutoBadge =
  | { kind: "old" }                                  // "Стара – ръчно"
  | { kind: "checking" }                             // "Проверява се…"
  | { kind: "pending"; minutes: number }             // "Чака авто · 37 мин"
  | { kind: "done"; reports: number | null }         // "Авто ✓ · 0 доклада"
  | { kind: "manual"; reason: string; reports: number | null };   // "Ръчно – причина"

/** The badge of an order, or null (a card order, an order outside the scheme). `startMs` = AUTO_CONFIRM_START. */
export function autoBadge(o: AutoOrderLike, startMs: number, now: number): AutoBadge | null {
  const st = o.auto_confirm_state ?? null;
  if (st === "done") return { kind: "done", reports: o.risk_reports_count ?? null };
  if (!AUTO_CONFIRM_ON) return null;
  if (o.status !== "new") return null;
  if (st === "pending") return { kind: "pending", minutes: Math.max(0, Math.ceil((Date.parse(o.auto_confirm_at ?? "") - now) / 60_000) || 0) };
  if (st === "checking") return { kind: "checking" };
  if (st === "skipped" || st === "stopped") return { kind: "manual", reason: o.auto_confirm_skip_reason || (st === "stopped" ? "спряно ръчно" : "—"), reports: o.risk_reports_count ?? null };
  if (Date.parse(o.created_at) < startMs) return { kind: "old" };
  return { kind: "checking" };   // a new order the check has not reached yet (the cron picks it up)
}

/** Waits for the automatic confirmation: NOT in anybody's "за обаждане" (owner, 07.12.2026). */
export const isAutoPending = (o: { status: string; auto_confirm_state?: string | null }): boolean =>
  AUTO_CONFIRM_ON && o.status === "new" && o.auto_confirm_state === "pending";

const reportsWord = (n: number | null) => (n == null ? "" : ` · ${n} ${n === 1 ? "доклад" : "доклада"}`);

/** The badge as text: "Авто ✓ · 0 доклада", "Ръчно – името изглежда непълно", "Чака авто · 37 мин", "Стара – ръчно". */
export function autoBadgeText(b: AutoBadge): string {
  switch (b.kind) {
    case "old": return "Стара – ръчно";
    case "checking": return "Проверява се…";
    case "pending": return `Чака авто · ${b.minutes} мин`;
    case "done": return `Авто ✓${reportsWord(b.reports)}`;
    case "manual": return `Ръчно – ${b.reason}${reportsWord(b.reports)}`;
  }
}

/** The line in the new-order e-mails to Коко / Деивид: do they call or not. */
export function staffCallLine(o: { auto_confirm_state?: string | null; auto_confirm_skip_reason?: string | null; created_at?: string | null; payment_method?: string | null }, startMs: number): string {
  const st = o.auto_confirm_state ?? null;
  if (o.payment_method === "card") return "Платена с карта – не звъни";
  if (!AUTO_CONFIRM_ON) return "Звънни за потвърждение";
  if (st === "pending" || st === "done") return "Авто – не звъни (потвърждава се автоматично)";
  if (st === "skipped" || st === "stopped") return `Звънни – ${o.auto_confirm_skip_reason || "ръчна проверка"}`;
  if (o.created_at && Date.parse(o.created_at) < startMs) return "Звънни";
  return "Звънни – проверката още не е минала";
}

const escHtml = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));

/** The call line as a box for the new-order e-mails (green = do not call, red = call). */
export function staffCallBoxHtml(line: string): string {
  const noCall = /не звъни/.test(line);
  return noCall
    ? `<div data-testid="call-line" style="background:#e7f6ec;border:1px solid #16a34a;color:#14532d;padding:10px 14px;font-size:16px;font-weight:700;margin-top:8px">📵 ${escHtml(line)}</div>`
    : `<div data-testid="call-line" style="background:#fdecec;border:1px solid #b42318;color:#7a1410;padding:10px 14px;font-size:16px;font-weight:700;margin-top:8px">📞 ${escHtml(line)}</div>`;
}
