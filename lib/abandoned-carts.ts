// Panel "Изоставени колички" (Bulgaria only): saved carts of customers who typed their phone in the checkout and never ordered, for the
// staff to phone. Pure logic (no server imports), so the client list and the tests use the very same rules; the database read is in
// lib/abandoned-carts-server.ts.
//
// A cart is listed when ALL of this holds:
//   - it is Bulgarian (not lang 'ro'), still open (status pending / emailed), and the customer typed a phone number;
//   - any value (the EUR 80 minimum was removed by the owner on 02.12.2026);
//   - it was abandoned (last activity) 1 to 24 hours ago -> section "recent"; older (up to 7 days, owner 02.12.2026) -> section "missed";
//   - it is the NEWEST such cart of that phone (one customer = one card, owner 02.12.2026);
//   - nobody has already called it off: not "не иска", not "грешен номер", not "не вдига" 3 times;
//   - the same customer (phone OR e-mail) has not placed an order since the cart was started (then it disappears by itself). "An order"
//     is countsAsOrderForCart, the same rule as the reminder e-mail: an expired / failed / cancelled unpaid CARD attempt is not one - the
//     cart stays in the list with the badge "Неуспешно плащане с карта" (cardFailedAt), so the caller can offer cash on delivery.

import { hasCardMoney, isCard } from "./payments";

export const CART_RECENT_FROM_H = 1;
export const CART_RECENT_TO_H = 24;
export const CART_KEEP_DAYS = 7;         // older carts are dropped from the panel altogether (was 14 until 02.12.2026)
export const CART_MAX_NO_ANSWER = 3;     // after this many "не вдига" the cart is hidden (was 2 until 02.12.2026)

/** will_order = "Поръча" (ordered on the phone: stays until the real order appears, then vanishes by itself), declined = "Не иска",
 *  no_answer = "Не вдига" (counted), wrong_number = "Грешен номер" (supabase/cart_calls_log.sql). */
export type CartCallState = "will_order" | "declined" | "no_answer" | "wrong_number";

/** The cart is off the list for good. */
export const cartCallClosed = (state: CartCallState | null | undefined, attempts: number): boolean =>
  state === "declined" || state === "wrong_number" || (state === "no_answer" && attempts >= CART_MAX_NO_ANSWER);

/** A cart_sessions row as read from the database (columns the call buttons add may be missing until the SQL has run). */
export type CartRow = {
  id: string;
  session_id?: string | null;
  email?: string | null;
  phone?: string | null;
  name?: string | null;
  items?: unknown;
  subtotal?: number | string | null;
  status?: string | null;
  lang?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  recovery_sent_at?: string | null;
  call_state?: string | null;
  call_attempts?: number | null;
  last_call_at?: string | null;
  call_by?: string | null;        // cart_sessions_notes.sql: who pressed the last call button
  call_note?: string | null;
  call_note_at?: string | null;
  call_note_by?: string | null;
};

export type OrderRef = {
  phone?: string | null; email?: string | null; created_at: string;
  status?: string | null; payment_method?: string | null; payment_status?: string | null; stripe_payment_intent?: string | null;
};

export type CartItemView = { name: string; slug: string; image: string | null; quantity: number; price: number };

export type AbandonedCart = {
  id: string;
  name: string;
  phone: string;
  email: string;
  items: CartItemView[];
  subtotal: number;
  updatedAt: string;           // last activity = when the customer left
  createdAt: string;
  emailedAt: string | null;    // the reminder e-mail went out at this time
  callState: CartCallState | null;
  callAttempts: number;
  lastCallAt: string | null;
  callBy: string | null;        // 'партньор' or the admin's e-mail
  note: string;
  noteAt: string | null;
  noteBy: string | null;
  cardFailedAt: string | null;  // the customer's newest unpaid card attempt since the cart started (badge "Неуспешно плащане с карта")
};

/** Phone as comparable digits: no spaces/+/dashes, no country code (359 / 40), no leading zero. "0888 123 456" = "+359888123456". */
export function phoneCore(p: string | null | undefined): string {
  let d = String(p ?? "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("359")) d = d.slice(3);
  else if (d.startsWith("40") && d.length >= 11) d = d.slice(2);
  return d.replace(/^0+/, "");
}

const ms = (iso: string | null | undefined): number => (iso ? Date.parse(iso) : NaN);

export function cartItems(raw: unknown): CartItemView[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((x) => {
    const it = (x ?? {}) as Record<string, unknown>;
    const cover = (it.coverImage ?? null) as { src?: unknown } | null;
    const image = typeof cover?.src === "string" ? cover.src : typeof it.image === "string" ? it.image : null;
    return {
      name: String(it.name ?? it.slug ?? "Продукт"),
      slug: String(it.slug ?? ""),
      image,
      quantity: Math.max(1, Number(it.quantity ?? it.qty ?? 1) || 1),
      price: Number(it.price ?? 0) || 0,
    };
  });
}

/** Which list a cart belongs to at `nowMs`: "wait" (left less than an hour ago, not yet), "recent" (1-24 h), "missed" (older). */
export function cartSection(updatedAt: string, nowMs: number): "wait" | "recent" | "missed" {
  const ageH = (nowMs - Date.parse(updatedAt)) / 3_600_000;
  if (!(ageH >= CART_RECENT_FROM_H)) return "wait";
  return ageH <= CART_RECENT_TO_H ? "recent" : "missed";
}

/** The carts to show (newest first). The 1 h / 24 h split is applied by the caller with cartSection (the screen's clock keeps ticking). */
export function selectAbandoned(rows: CartRow[], orders: OrderRef[], nowMs: number): AbandonedCart[] {
  // Later orders by phone / e-mail, newest-agnostic: a cart is covered when one of them was placed at or after the cart's start.
  // Real orders (countsAsOrderForCart) hide the cart; unpaid card attempts only mark it with the badge.
  const byPhone = new Map<string, number[]>();
  const byEmail = new Map<string, number[]>();
  const failPhone = new Map<string, number[]>();
  const failEmail = new Map<string, number[]>();
  for (const o of orders) {
    const t = ms(o.created_at);
    if (!Number.isFinite(t)) continue;
    const [ph, em_] = countsAsOrderForCart(o) ? [byPhone, byEmail] : [failPhone, failEmail];
    const pc = phoneCore(o.phone);
    if (pc.length >= 8) ph.set(pc, [...(ph.get(pc) ?? []), t]);
    const em = String(o.email ?? "").trim().toLowerCase();
    if (em) em_.set(em, [...(em_.get(em) ?? []), t]);
  }

  // One card per phone: only the newest open cart of the 7 days (by last activity). Decided BEFORE the call states, so an older cart
  // of the same customer never comes back when the newest one is closed.
  const newestByPhone = new Map<string, { id: string; t: number }>();
  for (const r of rows) {
    if (r.lang === "ro" || (r.status !== "pending" && r.status !== "emailed")) continue;
    const pc = phoneCore(r.phone);
    const t = ms(r.updated_at ?? r.created_at);
    if (pc.length < 8 || !Number.isFinite(t)) continue;
    const cur = newestByPhone.get(pc);
    if (!cur || t > cur.t || (t === cur.t && r.id > cur.id)) newestByPhone.set(pc, { id: r.id, t });
  }

  const out: AbandonedCart[] = [];
  for (const r of rows) {
    if (r.lang === "ro") continue;                                              // Romanian carts are not called from here
    if (r.status !== "pending" && r.status !== "emailed") continue;             // converted / opted out
    const pc = phoneCore(r.phone);
    if (pc.length < 8) continue;                                                // no phone, nothing to call
    const subtotal = Number(r.subtotal ?? 0);
    const state = (r.call_state ?? null) as CartCallState | null;
    const attempts = Number(r.call_attempts ?? 0) || 0;
    if (newestByPhone.get(pc)?.id !== r.id) continue;                           // an older cart of the same phone
    if (cartCallClosed(state, attempts)) continue;
    const updated = r.updated_at ?? r.created_at ?? "";
    const created = r.created_at ?? r.updated_at ?? "";
    if (!Number.isFinite(ms(updated))) continue;
    if ((nowMs - ms(updated)) / 86_400_000 > CART_KEEP_DAYS) continue;
    const startedAt = ms(created);
    const em = String(r.email ?? "").trim().toLowerCase();
    const ordered = [...(byPhone.get(pc) ?? []), ...(em ? byEmail.get(em) ?? [] : [])].some((t) => !Number.isFinite(startedAt) || t >= startedAt);
    if (ordered) continue;                                                      // the customer ordered after all
    const failed = [...(failPhone.get(pc) ?? []), ...(em ? failEmail.get(em) ?? [] : [])]
      .filter((t) => !Number.isFinite(startedAt) || t >= startedAt);

    out.push({
      id: r.id,
      name: (r.name ?? "").trim(),
      phone: String(r.phone ?? "").trim(),
      email: em,
      items: cartItems(r.items),
      subtotal,
      updatedAt: updated,
      createdAt: created,
      emailedAt: r.recovery_sent_at ?? (r.status === "emailed" ? r.updated_at ?? null : null),
      callState: state,
      callAttempts: attempts,
      lastCallAt: r.last_call_at ?? null,
      callBy: r.call_by ?? null,
      note: (r.call_note ?? "").trim(),
      noteAt: r.call_note_at ?? null,
      noteBy: r.call_note_by ?? null,
      cardFailedAt: failed.length ? new Date(Math.max(...failed)).toISOString() : null,
    });
  }
  return out.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

/** Whose cart it is, by the same product rule as the parcels (lib/shipment-split.ts lineGroup): a women's-collection piece = Деивид,
 *  anything else (watches, leather, the old jewellery line) = Коко. A mixed cart is on both lists. */
export function cartOwners(items: Pick<CartItemView, "slug">[], isWomen: (slug: string) => boolean): { koko: boolean; deivid: boolean } {
  return { koko: items.some((i) => !isWomen(i.slug)), deivid: items.some((i) => isWomen(i.slug)) };
}

/** "преди 3 ч 20 мин" */
export function fmtAgo(nowMs: number, iso: string): string {
  const min = Math.max(0, Math.round((nowMs - Date.parse(iso)) / 60_000));
  if (min < 60) return `преди ${min} мин`;
  const h = Math.floor(min / 60), m = min % 60;
  if (h < 48) return `преди ${h} ч${m ? ` ${m} мин` : ""}`;
  return `преди ${Math.floor(h / 24)} дни`;
}

// ── Recovery e-mail guard (30.11.2026, rule 01.12.2026) ─────────────────────────────────────────────────────────────────────────
// A cart becomes "converted" only when the order carries the very same sessionId; another tab/browser, a late debounced save or the
// "Не, имам само тази" answer left it "pending" and the customer got "Вашата количка ви очаква" after ordering (LR-RVDV8RNF, 29-30.11).
// So before ANY recovery e-mail: did the same e-mail OR phone order anything (any status) at or after (cart start - 48 h)? Then the cart
// is skipped. A NEW cart started more than 48 h after the customer's last order is a real new cart and gets the reminder.
// An unpaid card attempt is NOT an order here (owner, 01.12.2026): 3 of 4 orders that followed a "needless" reminder came from customers
// whose only earlier order was an expired card payment - the reminder is what brought them back.
export const ORDER_BEFORE_CART_H = 48;

/**
 * Does this order count as "the customer ordered" for the recovery guard? Everything does (cancelled / fake cash-on-delivery included),
 * EXCEPT a card order without card money: payment expired or failed, or cancelled while nothing was paid.
 */
export function countsAsOrderForCart(o: Pick<OrderRef, "status" | "payment_method" | "payment_status" | "stripe_payment_intent">): boolean {
  if (!isCard(o) || hasCardMoney(o)) return true;
  return !(o.payment_status === "expired" || o.payment_status === "failed" || o.status === "cancelled");
}

export type SessionContact = { session_id: string; email?: string | null; phone?: string | null; created_at?: string | null };

/** Earliest order time that can cover these carts: min(cart start) - 48 h. A cart without a start time makes it "any order" (null). */
export function ordersNeededSince(sessions: SessionContact[]): number | null {
  let min = Infinity;
  for (const s of sessions) {
    const t = ms(s.created_at);
    if (!Number.isFinite(t)) return null;
    if (t < min) min = t;
  }
  return Number.isFinite(min) ? min - ORDER_BEFORE_CART_H * 3_600_000 : null;
}

/**
 * session_ids whose customer (same e-mail, or same phone by phoneCore) has an order (countsAsOrderForCart) created at or after
 * (cart created_at - 48 h).
 * A cart without a readable created_at is covered by any order (the safe side: no reminder).
 */
export function sessionsWithOrders(sessions: SessionContact[], orders: OrderRef[]): Set<string> {
  // Newest order time per phone / e-mail is all the rule needs.
  const phones = new Map<string, number>();
  const emails = new Map<string, number>();
  const keep = (m: Map<string, number>, k: string, t: number) => { if (!(t <= (m.get(k) ?? -Infinity))) m.set(k, t); };
  for (const o of orders) {
    const t = ms(o.created_at);
    if (!Number.isFinite(t)) continue;
    if (!countsAsOrderForCart(o)) continue;                                    // an unpaid card attempt is not an order
    const pc = phoneCore(o.phone);
    if (pc.length >= 8) keep(phones, pc, t);
    const em = String(o.email ?? "").trim().toLowerCase();
    if (em) keep(emails, em, t);
  }
  const hit = new Set<string>();
  for (const s of sessions) {
    const em = String(s.email ?? "").trim().toLowerCase();
    const pc = phoneCore(s.phone);
    const last = Math.max(em ? emails.get(em) ?? -Infinity : -Infinity, pc.length >= 8 ? phones.get(pc) ?? -Infinity : -Infinity);
    if (last === -Infinity) continue;
    const started = ms(s.created_at);
    if (!Number.isFinite(started) || last >= started - ORDER_BEFORE_CART_H * 3_600_000) hit.add(s.session_id);
  }
  return hit;
}
