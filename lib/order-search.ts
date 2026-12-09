// Orders board search (owner panel, Коко, Деивид): name, e-mail, address, product, order ref, tracking and phone in ANY format.
// Pure: OrdersBoard.tsx, search-actions.ts and npm run test:staff use it. It runs over every loaded order of every status.
//
// EXACT vs SIMILAR (owner, 07.12.2026: "LR-9TZRX77T да ми показва само конкретната поръчка, а не подобни"):
//   - anything with a digit in it (order number, tracking, phone) is EXACT: the order number from its START (so it narrows while
//     typing, the whole number = that one order), the tracking number whole (or its first 8+), the phone (any format; last 6+ digits). Before, "LR-9TZRX77T" also matched every phone containing "977".
//   - an e-mail (has "@") is EXACT: the whole address.
//   - only text (a name, a city, a product) is SIMILAR, and Cyrillic <-> Latin both ways: "Васил" finds Vasil / Wasil / Vassil and
//     "Vasil" finds Васил.
import type { AdminOrder } from "./orders";

// Phone match is format-tolerant: strips spaces/+/dashes, drops 359 / leading 0,
// so "0888 123 456", "+359888123456", "888123456" all resolve to one core and
// one phone surfaces the client's whole order history.
export function phoneCore(p: string): string {
  let d = (p || "").replace(/\D/g, "").replace(/^00/, "");   // 00359 888 ... = +359 888 ...
  if (d.startsWith("359")) d = d.slice(3);
  else if (d.startsWith("40") && d.length >= 11) d = d.slice(2); // +40 7xx xxx xxx (Romania)
  return d.replace(/^0+/, "");
}
// Latin letters + digits only, lowercased — for order ref / tracking, so a dash
// or spaces don't matter ("LR-4B2K9" ↔ "lr4b2k9").
function alnum(s: string): string {
  return (s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

// Bulgarian Cyrillic -> Latin (streamlined system), then the usual spelling variants folded together, so every way of writing one
// name ends up as the same "skeleton": Васил / Vasil / Wasil / Vassil -> "vasil"; Йордан / Yordan / Jordan / Iordan -> "iordan";
// Жана / Zhana / Jana -> "iana"; Цветан / Tsvetan / Cvetan / Tzvetan -> "tsvetan"; Христо / Hristo / Khristo -> "hristo".
const CYR: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p",
  р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sht", ъ: "a", ь: "y", ю: "yu", я: "ya",
  ё: "yo", э: "e", ы: "i", є: "e", і: "i", ї: "i",
};
export function nameSkeleton(s: string): string {
  let t = (s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");   // ă â î ș ț é ... -> plain letters
  t = t.replace(/[а-яёэыєії]/g, (c) => CYR[c] ?? c);
  t = t
    .replace(/w/g, "v").replace(/ph/g, "f").replace(/kh/g, "h").replace(/q/g, "k").replace(/x/g, "ks")
    .replace(/tz/g, "ts").replace(/c(?!h)/g, "ts")
    .replace(/zh/g, "j").replace(/[jy]/g, "i")
    .replace(/[^a-z0-9@. ]+/g, " ")
    .replace(/([a-z])\1+/g, "$1")   // Vassil = Vasil, Anna = Ana
    .replace(/\s+/g, " ").trim();
  return t;
}

export type SearchKind = "exact" | "email" | "text";
/** Invisible marks a number copied from WhatsApp / the phone's contacts carries (‪+359 87…‬, zero-width, no-break space) - removed. */
export const cleanQuery = (raw: string): string => String(raw ?? "").replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, "").replace(/\u00A0/g, " ").trim();

export function searchKind(rawQuery: string): SearchKind {
  const q = cleanQuery(rawQuery);
  if (q.includes("@")) return "email";
  if (/\d/.test(q) || /^lr(ro)?[-\s]/i.test(q)) return "exact";   // a digit, or starts like an order number ("LR-J", "LRRO-")
  return "text";
}

/** Order number, matched from its START (owner 07.12.2026: "LR-J7FE" while typing must already show LR-J7FE...): every order number
 *  has the same length, so the whole number = that one order. "LR-9TZRX77T" = "lr 9tzrx77t" = "9TZRX77T" (without the LR).
 *  Never a piece from the middle (that was the old noise). */
function sameRef(ref: string, qa: string): boolean {
  const r = alnum(ref);
  if (!r || !qa) return false;
  if (r.startsWith(qa) && (qa.length >= 3 || qa === r)) return true;   // "lr-j7fe..." (at least LR + 1)
  return r.startsWith("lr") && qa.length >= 3 && r.slice(2).startsWith(qa);   // "j7fe..." without the LR
}

export function orderMatches(o: AdminOrder, rawQuery: string): boolean {
  const q = cleanQuery(rawQuery).toLowerCase();
  if (!q) return false;
  const kind = searchKind(q);

  if (kind === "email") return (o.email ?? "").trim().toLowerCase() === q;

  if (kind === "exact") {
    const qa = alnum(q);
    if (sameRef(o.order_ref ?? "", qa)) return true;
    const waybills = [o.tracking_number, ...(o.shipments ?? []).flatMap((p) => [p.tracking_number, p.econt_shipment_number])];
    // tracking: the whole number, or its start once 8+ characters are typed (Econt numbers are 13 digits)
    if (qa && waybills.some((w) => { const a = w ? alnum(String(w)) : ""; return !!a && (a === qa || (qa.length >= 8 && a.startsWith(qa))); })) return true;
    // phone: only a query without letters (digits, spaces, + - ( ) . /) - never the digits picked out of an order number.
    // owner 09.12.2026 ("0877763235 не излиза"): from its START while typing (4+ digits: 0877 -> 0877763 -> the whole number),
    // the whole number in any format, or its last 6+ digits.
    if (!/[a-zа-я]/i.test(q)) {
      const pc = phoneCore(o.phone ?? ""), qc = phoneCore(q);
      const typed = q.replace(/\D/g, "").length;
      if (pc && qc && (pc === qc || (typed >= 4 && pc.startsWith(qc)) || (qc.length >= 6 && pc.endsWith(qc)))) return true;
    }
    return false;
  }

  // text: name / city / address / product / e-mail, similar spellings and both alphabets
  const qs = nameSkeleton(q);
  if (!qs) return false;
  const fields = [o.name, o.email, o.address, o.city, ...(o.items ?? []).flatMap((it) => [it.name, it.slug?.replace(/-/g, " ")])];
  const sk = fields.filter(Boolean).map((f) => nameSkeleton(String(f)));
  if (sk.some((f) => f.includes(qs))) return true;
  // several words in any order (owner 08.12.2026): "денисов николай" = "Nikolai Denisov"; every word must be in the name / city / ...
  const words = qs.split(" ").filter(Boolean);
  return words.length > 1 && words.every((w) => sk.some((f) => f.includes(w)));
}

// For the server's database pre-filter (search-actions.ts): the same text in the other alphabet, plain spelling, so an older order
// whose name was typed in Latin is found by a Cyrillic query and the other way round. orderMatches() then decides.
const LAT2CYR: [RegExp, string][] = [
  [/sht/g, "щ"], [/zh/g, "ж"], [/ch/g, "ч"], [/sh/g, "ш"], [/ts|tz/g, "ц"], [/yu|ju|iu/g, "ю"], [/ya|ja|ia/g, "я"], [/kh/g, "х"], [/ph/g, "ф"],
  [/a/g, "а"], [/b/g, "б"], [/v|w/g, "в"], [/g/g, "г"], [/d/g, "д"], [/e/g, "е"], [/z/g, "з"], [/i/g, "и"], [/y|j/g, "й"], [/k|q/g, "к"],
  [/l/g, "л"], [/m/g, "м"], [/n/g, "н"], [/o/g, "о"], [/p/g, "п"], [/r/g, "р"], [/s/g, "с"], [/t/g, "т"], [/u/g, "у"], [/f/g, "ф"],
  [/h/g, "х"], [/c/g, "ц"], [/x/g, "кс"],
];
export function otherAlphabet(rawQuery: string): string {
  const q = rawQuery.trim().toLowerCase();
  if (/[а-я]/.test(q)) return q.replace(/[а-яё]/g, (c) => CYR[c] ?? c);
  let t = q;
  for (const [re, to] of LAT2CYR) t = t.replace(re, to);
  return t;
}
