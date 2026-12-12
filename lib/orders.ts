import { collapseEmailConfirm } from "@/lib/admin-names";
import { collapseFakeTwin } from "@/lib/fake-reason";
import { adminDb, getAdminSession } from "@/lib/supabase/admin-db";
import { RESERVING_STATUSES, RESERVING_STATUSES_LEGACY, RETURN_STATUSES, isReturn, isUnpaidCardAttempt } from "./order-status";

export type OrderItem = {
  name?: string;
  sku?: string;
  slug?: string;
  quantity?: number;
  qty?: number;
  price?: number;
  currency?: string;
  gift?: boolean;    // free gift line added by /api/order (lib/gifts.ts), stored at price 0
  giftFor?: string;  // slug of the clutch it came with
};

export type AdminOrder = {
  utm_source?: string | null;   // ad attribution of the landing (lib/attribution.ts); undefined until the migration adds the columns
  utm_medium?: string | null;
  utm_campaign?: string | null;
  fbclid?: string | null;
  id: number;
  order_ref: string | null;
  name: string | null;
  phone: string | null;
  email: string | null;
  city: string | null;
  post_code: string | null;
  address: string | null;
  shipping_method: string | null;
  courier: string | null;
  items: OrderItem[];
  total: number | null;
  subtotal: number | null;      // goods portion (after discounts) — null on legacy rows
  shipping_cost: number | null; // delivery portion of the COD total — null on legacy rows
  is_international?: boolean;    // Dubai test "soft decline" order — kept out of the normal queue
  ship_country?: string | null; // foreign destination country (international orders only)
  notes: string | null;
  status: string;
  call_state: string;
  call_notes: string | null;
  call_attempts: number;
  tracking_number: string | null;
  excluded_from_stock: boolean;
  // Авто-потвърждение (supabase/auto_confirm.sql, 07.12.2026) - absent until the SQL runs
  risk_reports_count?: number | null; risk_check_status?: string | null; risk_checked_at?: string | null;
  auto_confirm_state?: string | null; auto_confirm_at?: string | null; auto_confirm_skip_reason?: string | null;
  last_attempt_at: string | null;
  call_attempt_times?: string[]; // ISO timestamps, one per "не вдига" press
  return_reviewed?: boolean; // undefined until the migration runs (resilient fallback)
  is_manual?: boolean;
  cancel_category?: string | null;
  cancel_reason?: string | null;
  promo_code?: string | null;      // undefined until the orders_promo migration runs
  promo_discount?: number | null;
  card_discount?: number | null;     // 5% off for paying by card (supabase/orders_card_discount.sql); undefined until that migration runs
  return_kind?: string | null;         // 'uncollected' | 'refused' | null — until orders_return_kind migration
  return_dwell_days?: number | null;   // calendar days at the final office before returning
  returning_at?: string | null;        // when the parcel started coming back (set by cron/manual, going forward)
  restocked_at?: string | null;        // when we received it back — leather +1 done; idempotency key
  restocked_source?: string | null;    // 'cron' | 'button' (before 12.12.2026) | 'shelf' | 'scrap'
  return_received_at?: string | null;  // Econt has the return back - "Върната - чака проверка" until На рафта / Брак
  // Рекламация — a delivered parcel the customer sent back and got the money for
  // (supabase/orders_complaints.sql). The order itself stays `completed`; these
  // fields carry the claim. Undefined until that migration runs.
  complaint_at?: string | null;           // NOT NULL = this order has a рекламация
  complaint_reason?: string | null;
  complaint_amount?: number | null;       // money given back, in the order's own currency (EUR / RON)
  complaint_state?: string | null;        // 'open' | 'resolved' | 'rejected'
  complaint_resolved_at?: string | null;
  complaint_restocked_at?: string | null; // the goods were physically put back in stock (once)
  // Card payments (supabase/stripe_payments.sql) — undefined until that migration runs (= cash on delivery).
  payment_method?: string | null;      // 'cod' | 'card'
  payment_status?: string | null;      // 'unpaid' | 'pending' | 'paid' | 'expired' | 'failed' | 'refunded'
  paid_at?: string | null;
  stripe_payment_intent?: string | null;
  stripe_session_id?: string | null;   // cs_test_... / cs_live_...: tells a test payment from a live one (lib/stripe-mode.ts)
  confirm_email_sent_at?: string | null;   // "Потвърдете поръчката си" e-mail sent (supabase/orders_email_confirm.sql)
  email_confirmed_at?: string | null;      // the customer confirmed with the e-mail's button
  duplicate_dismissed_at?: string | null; // owner pressed "Не е дубликат" (supabase/orders_duplicates.sql); undefined until that migration runs
  created_at: string;
  partner_mark?: import("./partner/marks").PartnerMark | null;   // the partner's latest mark (partner_order_state), read-only here
  // Multi-storefront fields (chronobg integration, 25.11.2026). Undefined until migration runs.
  source_site?: string | null;          // 'lorenzo-ricci' | 'chronobg' | ...
  external_order_id?: string | null;    // idempotency key from the source store
  needs_review?: boolean | null;        // items could not be parsed automatically
  raw_payload?: object | null;          // original webhook body
  light?: boolean;                      // panel speed (07.12.2026): only the fields for counters / filters; the full order is loaded on demand
  updated_at?: string | null;           // bumped by trg_enforce_tracking on every change: the optimistic-lock token (lib/order-conflict.ts)
  // Econt label made from the panel (supabase/econt_labels.sql). Undefined until that migration runs.
  shipments?: ParcelView[];   // the order's parcels (order_shipments, lib/shipments.ts): 1, or 2 for a mixed order
  /** "Непотърсени": a parcel of it waiting at the customer's Econt office since day 3+ (set by the orders page from Econt; Коко / Деивид
   *  get only HIS parcel's). group: whose parcel; info: lib/partner/pickup.ts. */
  pickups?: { group: "partner" | "fulfillment"; awb?: string; log?: import("./pickup-calls").PickupLog | null; info: { day: number; office: string; since: string; returnsInDays: number } }[];
  econt_shipment_number?: string | null;
  /** Коко / Деивид on a MIXED order: the page cut it to his parcel (lib/staff-order-view.ts). viewOnly = no order-level actions. */
  staff_part?: { other: string; viewOnly: boolean; parts?: { who: string; mine: boolean; items: string; amount: number }[] };
  econt_label_pdf_url?: string | null;
  econt_label_status?: "none" | "pending" | "created" | "error" | "cancelled" | null;
  econt_label_error?: string | null;
  econt_label_created_at?: string | null;
};

// Three-metric customer profile (our data only).
export type CustomerHistory = { confirmed: number; refused: number; notTaken: number };

export type StatusLogRow = {
  order_id: number;
  old_status: string | null;
  new_status: string | null;
  changed_by_email: string | null;
  changed_at: string;
  change_number: number;
};

// Re-exported from the client-safe module so existing server-side importers keep
// working (`import { RESERVING_STATUSES, isReturn } from "@/lib/orders"`). Client
// components must import them from "@/lib/order-status" directly (this file pulls
// in next/headers and can't be bundled client-side).
export { RESERVING_STATUSES, RETURN_STATUSES, isReturn };

const BASE_COLUMNS =
  "id, order_ref, name, phone, email, city, post_code, address, shipping_method, courier, items, total, subtotal, shipping_cost, notes, status, call_state, call_notes, call_attempts, tracking_number, excluded_from_stock, is_international, ship_country, created_at";
const ORDER_COLUMNS = `${BASE_COLUMNS}, last_attempt_at, call_attempt_times, return_reviewed, is_manual, cancel_category, cancel_reason`;
// Added by supabase/stripe_payments.sql — the RICHEST tier, so a database without them still reads fine.
const PAYMENT_COLUMNS = "payment_method, payment_status, paid_at, stripe_payment_intent, stripe_session_id";

export async function getOrders(limit = 1000, ids?: number[]): Promise<AdminOrder[]> {
  const supabase = await adminDb();
  // "*" FIRST: it returns whatever columns this database has, so a column the code knows but a migration never added can
  // never hide the others. (24.10.2026: return_reviewed was never migrated, every named tier below failed on it and the board
  // fell back to BASE_COLUMNS - no payment_method / payment_status - so paid card orders showed as "Наложен платеж · неплатено".)
  // The named tiers stay only as a fallback should "*" itself ever fail.
  const tiers = [
    "*",
    `${ORDER_COLUMNS}, promo_code, promo_discount, return_kind, return_dwell_days, returning_at, restocked_at, restocked_source, ${PAYMENT_COLUMNS}, card_discount`,
    `${ORDER_COLUMNS}, promo_code, promo_discount, return_kind, return_dwell_days, returning_at, restocked_at, restocked_source, ${PAYMENT_COLUMNS}`,
    `${ORDER_COLUMNS}, promo_code, promo_discount, return_kind, return_dwell_days, returning_at, restocked_at, restocked_source`,
    `${ORDER_COLUMNS}, promo_code, promo_discount, return_kind, return_dwell_days`,
    `${ORDER_COLUMNS}, promo_code, promo_discount`,
    ORDER_COLUMNS,
    BASE_COLUMNS,
  ];
  let data: unknown = null;
  let lastError: { message: string } | null = null;
  for (const cols of tiers) {
    let q = supabase.from("orders").select(cols);
    if (ids) q = q.in("id", ids.length ? ids : [-1]);   // the panel's "load these in full" (light-actions.ts)
    const res = await q.order("created_at", { ascending: false }).limit(limit);
    if (!res.error) { data = res.data; lastError = null; break; }
    lastError = res.error;
  }
  if (lastError) {
    console.error("[orders] read error:", lastError.message);
    return [];
  }
  const orders = (data ?? []) as AdminOrder[];
  // the partner's marks (his buttons on /partner): a badge on the card, never the order's status
  const refs = orders.map((o) => o.order_ref).filter((r): r is string => !!r);
  const marks = new Map<string, { status: string; note: string | null; updated_at: string }>();
  for (let i = 0; i < refs.length; i += 300) {
    const m = await supabase.from("partner_order_state").select("order_ref, status, note, updated_at").in("order_ref", refs.slice(i, i + 300));
    if (m.error) { console.error("[orders] partner marks unavailable:", m.error.message); break; }
    for (const r of m.data ?? []) marks.set(String(r.order_ref), r as { status: string; note: string | null; updated_at: string });
  }
  for (const o of orders) {
    const m = o.order_ref ? marks.get(o.order_ref) : undefined;
    o.partner_mark = m && (m.status !== "new" || (m.note ?? "").trim()) ? { status: m.status, note: (m.note ?? "").trim(), at: m.updated_at } : null;
  }
  return orders;
}

// Computed reservation (Variant A). Inventory follows the status automatically:
//  - new / confirmed / shipped / completed (+ pending_payment: an open card payment) reduce available (held indefinitely)…
//  - …EXCEPT orders flagged excluded_from_stock (test / fake).
//  cancelled / returned never count (goods came back / never left).
export async function getReservedMap(): Promise<Record<string, number>> {
  const supabase = await adminDb();
  const query = (statuses: readonly string[]) =>
    supabase.from("orders").select("items, status, excluded_from_stock").in("status", statuses as string[]);
  // pending_payment (open card payments) also holds stock. Before supabase/stripe_payments.sql has added that enum value,
  // Postgres rejects it inside IN (...) — fall back to the legacy list so this column never blanks.
  let { data, error } = await query(RESERVING_STATUSES);
  if (error) ({ data, error } = await query(RESERVING_STATUSES_LEGACY));
  if (error) {
    console.error("[orders] reserved error:", error.message);
    return {};
  }
  const map: Record<string, number> = {};
  for (const row of (data ?? []) as { items: OrderItem[]; excluded_from_stock: boolean }[]) {
    if (row.excluded_from_stock) continue;
    for (const it of row.items ?? []) {
      const slug = String(it.slug ?? "");
      if (!slug) continue;
      map[slug] = (map[slug] ?? 0) + Math.max(1, Number(it.quantity ?? it.qty ?? 1));
    }
  }
  return map;
}

// Internal customer profile by phone (OUR data only — never external lists):
//  confirmed = said yes on the phone · refused = said no · notTaken = shipment returned.
export async function getCustomerHistories(
  phones: string[],
): Promise<Record<string, CustomerHistory>> {
  const uniq = Array.from(new Set(phones.filter(Boolean)));
  if (!uniq.length) return {};
  const supabase = await adminDb();
  // Include return_kind so "невзел" (notTaken) counts ONLY uncollected returns —
  // the real no-shows (seller pays both legs), not refused-after-inspection.
  // Falls back to counting any return if the column isn't migrated yet.
  // payment_status (stripe_payments.sql) lets unpaid card attempts (pending_payment / expired) be ignored.
  type Row = { phone: string; status: string; call_state: string; return_kind?: string | null; payment_status?: string | null };
  let rows: Row[] | null = null;
  let lastError: { message: string } | null = null;
  for (const cols of [
    "phone, status, call_state, return_kind, payment_status",
    "phone, status, call_state, return_kind",
    "phone, status, call_state",
  ]) {
    const res = await supabase.from("orders").select(cols).in("phone", uniq);
    if (!res.error) { rows = (res.data ?? []) as unknown as Row[]; break; }
    lastError = res.error;
  }
  if (!rows) { console.error("[orders] history error:", lastError?.message); return {}; }
  const map: Record<string, CustomerHistory> = {};
  for (const row of rows) {
    if (isUnpaidCardAttempt(row)) continue; // an unpaid card attempt is not a customer event
    const p = row.phone;
    if (!map[p]) map[p] = { confirmed: 0, refused: 0, notTaken: 0 };
    if (row.call_state === "confirmed") map[p].confirmed++;
    if (row.call_state === "refused") map[p].refused++;
    // невзел = uncollected only. If return_kind is absent (not migrated / column
    // not selected), fall back to counting any return. Covers both return
    // sub-statuses (returning / restocked) + the legacy value.
    if (isReturn(row.status) && (row.return_kind === "uncollected" || row.return_kind === undefined)) {
      map[p].notTaken++;
    }
  }
  return map;
}

// Order history (owner, 27.11.2026: for EVERY role, was owner only). Scope = the ids the caller passes, which the page has
// already cut to what this role may see (lib/fulfillment-filter.ts for Koko). The partner's own marks (partner_status_log, by
// order_ref) are merged in as "партньор" rows, so everyone sees that Деивид called. Read with the service role (rls_lockdown.sql).
export async function getStatusLog(orderIds: number[], refsById?: Record<number, string | null>): Promise<Record<number, StatusLogRow[]>> {
  if (!orderIds.length) return {};
  if (!(await getAdminSession())) return {};
  const supabase = await adminDb();
  const map: Record<number, StatusLogRow[]> = {};
  // 08.12.2026: the database answers at most 1000 rows a request. 300 orders have more history rows than that, and the cut fell on
  // the NEWEST rows (today's "Не вдига", fake marks …). Each chunk is now read page by page until a short page.
  const PAGE = 1000;
  for (let i = 0; i < orderIds.length; i += 300) {
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase
        .from("order_status_log")
        .select("order_id, old_status, new_status, changed_by_email, changed_at, change_number")
        .in("order_id", orderIds.slice(i, i + 300))
        .order("changed_at", { ascending: true }) // chronological: oldest → newest
        .order("order_id", { ascending: true }).order("change_number", { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) return {};
      for (const row of (data ?? []) as StatusLogRow[]) (map[row.order_id] ??= []).push(row);
      if ((data ?? []).length < PAGE) break;
    }
  }
  const idByRef = new Map(Object.entries(refsById ?? {}).filter(([, r]) => r).map(([id, r]) => [String(r), Number(id)]));
  if (idByRef.size) {
    const refs = [...idByRef.keys()];
    const PARTNER_WORD: Record<string, string> = { new: "нова", called: "обадено", confirmed: "потвърдена", cancelled: "отказана", no_answer: "не вдига" };
    for (let i = 0; i < refs.length; i += 300) {
      const { data } = await supabase.from("partner_status_log").select("order_ref, old_status, new_status, new_note, changed_at").in("order_ref", refs.slice(i, i + 300));
      for (const r of (data ?? []) as { order_ref: string; old_status: string | null; new_status: string | null; new_note: string | null; changed_at: string }[]) {
        const id = idByRef.get(r.order_ref);
        if (id == null) continue;
        const what = r.new_status !== r.old_status ? PARTNER_WORD[r.new_status ?? ""] ?? r.new_status ?? "" : `бележка: ${r.new_note ?? ""}`;
        (map[id] ??= []).push({ order_id: id, old_status: "партньор", new_status: what, changed_by_email: "Деивид", changed_at: r.changed_at, change_number: 0 });
      }
    }
    for (const k of Object.keys(map)) map[Number(k)].sort((a, b) => a.changed_at.localeCompare(b.changed_at));
  }
  for (const k of Object.keys(map)) map[Number(k)] = collapseFakeTwin(collapseEmailConfirm(map[Number(k)]));   // e-mail confirmation / fake mark with its reason = one row
  return map;
}

/** One parcel as the owner's board shows it (lib/shipments.ts ShipmentRow + whether the order's money is already in Stripe). */
export type ParcelView = {
  id: number; ship_group: "partner" | "fulfillment"; items: OrderItem[]; cod_amount: number; shipping_amount: number; goods_amount: number; mixed: boolean;
  status: string; return_kind?: string | null; tracking_number?: string | null;
  econt_shipment_number?: string | null; econt_label_status?: string | null; econt_label_error?: string | null; econt_label_account?: string | null;
  paid: boolean;
  return_received_at?: string | null; return_decision?: string | null;   // a returned parcel: back at our office / На рафта | Брак
};
