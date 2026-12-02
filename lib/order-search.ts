// Orders board search (owner panel, Коко, Деивид): name, e-mail, address, product, order ref, tracking and phone in ANY format.
// Pure: OrdersBoard.tsx and npm run test:staff use it. It runs over every loaded order of every status (the board passes them all).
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
// or spaces don't matter ("LR-4B2K9" ↔ "lr4b2k9" ↔ "4b2k9").
function alnum(s: string): string {
  return (s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}
export function orderMatches(o: AdminOrder, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return false;
  // name (keeps Cyrillic)
  if ((o.name ?? "").toLowerCase().includes(q)) return true;
  // e-mail (full or partial, case-insensitive)
  if ((o.email ?? "").toLowerCase().includes(q)) return true;
  // address / city (office name, street, Econt code - whatever the customer was found by)
  if ((o.address ?? "").toLowerCase().includes(q)) return true;
  if ((o.city ?? "").toLowerCase().includes(q)) return true;
  // product name / slug
  if ((o.items ?? []).some((it) =>
    (it.name ?? "").toLowerCase().includes(q) || (it.slug ?? "").toLowerCase().includes(q)
  )) return true;
  // order ref / tracking number (punctuation-tolerant)
  const qa = alnum(q);
  if (qa) {
    if (alnum(o.order_ref ?? "").includes(qa)) return true;
    if (alnum(o.tracking_number ?? "").includes(qa)) return true;
  }
  // phone (format-tolerant) — only once the query has enough digits to be a phone
  const qDigits = q.replace(/\D/g, "");
  if (qDigits.length >= 3) {
    const pc = phoneCore(o.phone ?? "");
    const qc = phoneCore(q);
    if (pc && qc && pc.includes(qc)) return true;
  }
  return false;
}

