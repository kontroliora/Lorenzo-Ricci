import { orderGroups, isMixedOrder, type ShipGroupKey, type SplitOrder } from "./shipment-split";
import { restockOrderOnce } from "./shipments";
import { heldLines, noteStock, restockStock } from "./stock-ledger";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hasCardMoney, cardMoneyMissing } from "./payments";
import { refreshStockPages } from "./stock-pages";

const BASE = "https://ee.econt.com/services/Shipments/ShipmentService";

// Factory: returns the right credentials per source site.
// For 'chronobg': uses CHRONOBG_ECONT_USERNAME / CHRONOBG_ECONT_PASSWORD (never falls back to LR).
// For everything else: uses ECONT_USER / ECONT_PASS (Lorenzo Ricci account).
export function getEcontAuth(sourceSite?: string | null): { header: string; available: boolean } {
  if (sourceSite === "chronobg") {
    const user = process.env.CHRONOBG_ECONT_USERNAME ?? "";
    const pass = process.env.CHRONOBG_ECONT_PASSWORD ?? "";
    if (!user || !pass) return { header: "", available: false };
    return { header: "Basic " + Buffer.from(`${user}:${pass}`).toString("base64"), available: true };
  }
  const user = process.env.ECONT_USER ?? "";
  const pass = process.env.ECONT_PASS ?? "";
  return { header: "Basic " + Buffer.from(`${user}:${pass}`).toString("base64"), available: !!(user && pass) };
}

function authHeader(sourceSite?: string | null): string {
  return getEcontAuth(sourceSite).header;
}

/** Which Econt account an order belongs to (the key getEcontAuth reads): chronobg has its own, everything else is ours. */
export const econtAccountOf = (sourceSite?: string | null): "chronobg" | "lorenzo-ricci" =>
  sourceSite === "chronobg" ? "chronobg" : "lorenzo-ricci";

export type EcontStatus = {
  shipmentNumber: string;
  shortDeliveryStatus: string | null;   // "Доставена", "Пътува по линия", "Върната"…
  shortDeliveryStatusEn: string | null;
  deliveryTime: number | null;          // epoch ms — set once delivered
  error: string | null;
};

export type EcontVerdict = "delivered" | "returned" | "in_transit" | "unknown";

export async function getShipmentStatuses(awbs: string[], sourceSite?: string | null): Promise<EcontStatus[]> {
  const clean = awbs.map((a) => String(a).replace(/\s+/g, "")).filter(Boolean);
  if (!clean.length) return [];
  const r = await fetch(`${BASE}.getShipmentStatuses.json`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: authHeader(sourceSite) },
    body: JSON.stringify({ shipmentNumbers: clean }),
    cache: "no-store",
  });
  const data = (await r.json()) as {
    shipmentStatuses?: Array<{ status: Record<string, unknown> | null; error: { message?: string } | null }>;
  };
  return (data.shipmentStatuses ?? []).map((s) => {
    const st = (s.status ?? {}) as Record<string, unknown>;
    return {
      shipmentNumber: String(st.shipmentNumber ?? ""),
      shortDeliveryStatus: (st.shortDeliveryStatus as string) ?? null,
      shortDeliveryStatusEn: (st.shortDeliveryStatusEn as string) ?? null,
      deliveryTime: (st.deliveryTime as number) ?? null,
      error: s.error?.message ?? null,
    };
  });
}

// DEBUG (Stage 1 research): return the COMPLETE raw getShipmentStatuses payload,
// unmapped — so we can inspect every structured field (office codes/types, event
// history, flags, deliveryTime) and find which ones reliably distinguish a
// transit office from the recipient's final office / "available for pickup".
export async function getShipmentStatusesRaw(awbs: string[], sourceSite?: string | null): Promise<unknown> {
  const clean = awbs.map((a) => String(a).replace(/\s+/g, "")).filter(Boolean);
  if (!clean.length) return { shipmentStatuses: [] };
  const r = await fetch(`${BASE}.getShipmentStatuses.json`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: authHeader(sourceSite) },
    body: JSON.stringify({ shipmentNumbers: clean }),
    cache: "no-store",
  });
  return await r.json();
}

// ── Structured analysis of a raw getShipmentStatuses object (Stage 1 fields) ──
// All decisions use structured, code-based fields — never office-name text.
type RawEvent = { destinationType?: string; officeCode?: string | null; time?: number; officeName?: string };
export type RawStatus = {
  shipmentNumber?: string;
  sendTime?: number | null;          // set ONLY when Econt physically accepts the parcel
  deliveryTime?: number | null;      // set on delivery
  cdCollectedTime?: number | null;   // set when COD is collected
  receiverDeliveryType?: string;     // "office" | "door"
  receiverOfficeCode?: string | null;
  storageOfficeName?: string | null; // where the parcel currently sits — the office name to tell the customer
  deliveryAttemptCount?: number | null;
  shortDeliveryStatus?: string | null;
  trackingEvents?: RawEvent[];
};

export type ShipmentAnalysis = {
  accepted: boolean;                 // Econt physically took it (sendTime != null) — Email 1 gate
  shippedAtMs: number | null;        // = sendTime
  delivered: boolean;                // never remind
  returned: boolean;                 // completed return ("върната" in status text)
  returning: boolean;                // heading back to sender (in progress) OR returned — Email 1 must never call this "on its way"
  deliveryType: string;              // "office" | "door"
  atFinalOffice: boolean;            // at recipient's final office AND not collected
  arrivedAtFinalOfficeMs: number | null; // count the 4-5 days from HERE, not from ship date
  deliveryAttemptCount: number;      // >0 → a failed door attempt (parcel parked at office)
  officeName: string;                // storageOfficeName → final-office event name → "" (for the reminder)
  finalOfficeCode: string | null;    // Econt code of the office holding the parcel (to look up its address)
  // Where arrivedAtFinalOfficeMs came from: the recipient office code, the door-delivery fallback, or nothing.
  // "door_no_data": a failed door attempt but no pickup-office event after it - left unknown on purpose (never guessed).
  finalOfficeSource: "office_code" | "door_fallback" | "door_no_data" | null;
};

const FINAL_OFFICE_TYPES = new Set(["in_delivery_office", "in_pickup_office"]);
// Return-to-sender events (in progress OR completed) — the reliable signal that
// a parcel is no longer heading to the customer. Shared by analyzeShipment (the
// Email-1 gate) and classifyReturn (the uncollected/refused split).
const RETURN_EVENT_TYPES = new Set(["returned_to_sender", "is_returning_to_sender"]);

/** When the parcel reached the customer's own office (04.12.2026): analyzeShipment's arrival, or - our account's events now say
 *  destinationType "office" instead of "in_delivery_office" / "in_pickup_office" - the first event at the receiver's office code.
 *  Used by the "Непотърсени" tab and the shipment guard; analyzeShipment itself is unchanged (the customer e-mails read it). */
export function arrivalAtCustomerOffice(raw: unknown, a: ShipmentAnalysis): number | null {
  if (a.arrivedAtFinalOfficeMs != null) return a.arrivedAtFinalOfficeMs;
  const s = (raw ?? {}) as RawStatus;
  const roc = s.receiverOfficeCode == null ? null : String(s.receiverOfficeCode);
  if (!roc) return null;
  const e = (Array.isArray(s.trackingEvents) ? s.trackingEvents : []).find((x) => x?.officeCode != null && String(x.officeCode) === roc && /office/i.test(String(x.destinationType ?? "")));
  return e ? Number(e.time) || null : null;
}

/** Is the parcel waiting for the customer at an Econt office RIGHT NOW (04.12.2026, the "пратката ви чака" e-mail)? Not delivered,
 *  not collected, not on its way back, it reached the customer's office (arrivalAtCustomerOffice, or the door-delivery fallback's
 *  office) AND nothing after the arrival shows it moved: no hand-over, no return, no event at another office - so a parcel that was handed over, moved on or is going back
 *  never counts, even when Econt's other fields lag. null = not waiting. */
export function waitingAtOffice(raw: unknown, a: ShipmentAnalysis): { sinceMs: number; officeCode: string } | null {
  const s = (raw ?? {}) as RawStatus;
  if (a.delivered || a.returning || a.returned || s.deliveryTime != null || s.cdCollectedTime != null) return null;
  const since = arrivalAtCustomerOffice(raw, a);
  const code = a.finalOfficeCode ?? (s.receiverOfficeCode == null ? null : String(s.receiverOfficeCode));
  if (since == null || !code) return null;
  // after the arrival, no event may be with the customer, on the way back, or at ANOTHER office (moved on / redirected).
  // Events without an office (notices) don't count either way.
  const events = Array.isArray(s.trackingEvents) ? s.trackingEvents : [];
  for (const e of events) {
    if (!(Number(e?.time) > since)) continue;
    const t = String(e?.destinationType ?? "");
    if (t === "client" || RETURN_EVENT_TYPES.has(t)) return null;
    if (e?.officeCode != null && String(e.officeCode) !== code) return null;
  }
  return { sinceMs: since, officeCode: code };
}

export function analyzeShipment(raw: unknown): ShipmentAnalysis {
  const s = (raw ?? {}) as RawStatus;
  const events = Array.isArray(s.trackingEvents) ? s.trackingEvents : [];
  const roc = s.receiverOfficeCode == null ? null : String(s.receiverOfficeCode);
  const lastType = events.length ? events[events.length - 1]?.destinationType : null;

  const delivered = s.deliveryTime != null || s.cdCollectedTime != null || lastType === "client";
  const returned = String(s.shortDeliveryStatus ?? "").toLowerCase().includes("върната");
  // Robust "heading back to sender" check: any return event in the history, OR
  // the completed-return text. Catches is_returning_to_sender (in progress),
  // which the "върната" text alone misses — the LR-K2Y30V email-after-return bug.
  const returning = returned || events.some((e) => RETURN_EVENT_TYPES.has(e?.destinationType ?? ""));

  // First arrival at the recipient's FINAL office (structural: type ∈ final-set
  // AND officeCode === receiverOfficeCode). Transit offices/hubs have other codes.
  let arrivedAtFinalOfficeMs: number | null = null;
  let finalOfficeName = "";
  let finalOfficeCode: string | null = null;
  for (const e of events) {
    if (FINAL_OFFICE_TYPES.has(e?.destinationType ?? "") && e?.officeCode != null && roc != null && String(e.officeCode) === roc) {
      arrivedAtFinalOfficeMs = Number(e.time) || null;
      finalOfficeName = String(e.officeName ?? "");
      finalOfficeCode = String(e.officeCode);
      break;
    }
  }
  // Door delivery with a failed attempt: Econt gives no receiver office code (the parcel was addressed to a door), so the
  // match above can't find where it was parked. Fallback: the first in_pickup_office event AFTER the attempt, i.e. after the
  // last event that is not an office event (the courier run). No such event = unknown, never a guess.
  let finalOfficeSource: ShipmentAnalysis["finalOfficeSource"] = arrivedAtFinalOfficeMs != null ? "office_code" : null;
  const attempts = Number(s.deliveryAttemptCount ?? 0) || 0;
  if (arrivedAtFinalOfficeMs == null && String(s.receiverDeliveryType ?? "") === "door" && attempts > 0) {
    let attemptIdx = -1;
    events.forEach((e, i) => {
      const t = e?.destinationType ?? "";
      if (t && t !== "prepared" && !FINAL_OFFICE_TYPES.has(t) && !RETURN_EVENT_TYPES.has(t)) attemptIdx = i;
    });
    const parked = attemptIdx >= 0
      ? events.slice(attemptIdx + 1).find((e) => e?.destinationType === "in_pickup_office" && e?.officeCode != null && Number(e?.time) > 0)
      : undefined;
    if (parked) {
      arrivedAtFinalOfficeMs = Number(parked.time);
      finalOfficeName = String(parked.officeName ?? "");
      finalOfficeCode = String(parked.officeCode);
      finalOfficeSource = "door_fallback";
    } else {
      finalOfficeSource = "door_no_data";
    }
  }

  // Which office to name in the reminder: the live storage location first, then
  // the final-office event name, else empty (template omits the name gracefully).
  const officeName = String(s.storageOfficeName ?? "").trim() || finalOfficeName || "";

  return {
    accepted: s.sendTime != null,
    shippedAtMs: s.sendTime != null ? Number(s.sendTime) : null,
    delivered,
    returned,
    returning,
    deliveryType: String(s.receiverDeliveryType ?? ""),
    atFinalOffice: arrivedAtFinalOfficeMs != null && !delivered && !returned,
    arrivedAtFinalOfficeMs,
    deliveryAttemptCount: attempts,
    officeName,
    finalOfficeCode,
    finalOfficeSource,
  };
}

// ── Return classification ────────────────────────────────────────────────────
// Econt gives NO explicit reason code — a return reads identically whether the
// parcel expired in storage or the customer refused it (destinationType
// returned_to_sender / is_returning_to_sender, detail "Връщане на пратката",
// lastProcessedInstruction "return"). rejectReturnParcelPaySide is a per-shipment
// CONFIG (set even on delivered parcels), not who actually paid. The reliable
// signal is DWELL at the recipient's final office: uncollected parcels sit the
// full ~7-working-day storage window (≈8-9 calendar days) before auto-returning;
// refused ones come back in 1-2 days. A door delivery with failed attempts and
// no contact is treated as uncollected too.
export const RETURN_UNCOLLECTED_DAYS = 6; // calendar-day dwell threshold (configurable)

export type ReturnKind = "uncollected" | "refused" | "unknown";

export function classifyReturn(raw: RawStatus): { kind: ReturnKind; dwellDays: number | null } {
  const events = Array.isArray(raw.trackingEvents) ? raw.trackingEvents : [];
  const roc = raw.receiverOfficeCode == null ? null : String(raw.receiverOfficeCode);

  let arrivedMs: number | null = null;   // first arrival at the recipient's FINAL office
  let returnMs: number | null = null;    // when it started heading back
  for (const e of events) {
    if (arrivedMs == null && FINAL_OFFICE_TYPES.has(e?.destinationType ?? "") && e?.officeCode != null && roc != null && String(e.officeCode) === roc) {
      arrivedMs = Number(e.time) || null;
    }
    if (returnMs == null && RETURN_EVENT_TYPES.has(e?.destinationType ?? "")) {
      returnMs = Number(e.time) || null;
    }
  }

  let dwellDays: number | null = null;
  if (arrivedMs != null && returnMs != null && returnMs >= arrivedMs) {
    dwellDays = Math.round(((returnMs - arrivedMs) / 86_400_000) * 10) / 10;
  }

  const doorFailed = String(raw.receiverDeliveryType ?? "") === "door" && (Number(raw.deliveryAttemptCount ?? 0) || 0) > 0;

  let kind: ReturnKind = "unknown";
  if (dwellDays != null) kind = dwellDays >= RETURN_UNCOLLECTED_DAYS ? "uncollected" : "refused";
  else if (doorFailed) kind = "uncollected";

  return { kind, dwellDays };
}

// Verdict straight from a raw status (delivered / returned / in_transit).
export function rawVerdict(raw: RawStatus): EcontVerdict {
  const bg = String(raw.shortDeliveryStatus ?? "").toLowerCase();
  const events = Array.isArray(raw.trackingEvents) ? raw.trackingEvents : [];
  const lastType = events.length ? events[events.length - 1]?.destinationType : null;
  // A return counts the moment Econt emits a return event ANYWHERE in the history,
  // not just as the newest one. While the parcel travels back it keeps emitting
  // ordinary transit events (courier_direction / in_pickup_office) and the text
  // reads "Връща се към подател" — which contains no "върната" — so the old
  // last-event-or-text test missed the entire return journey and froze the order
  // on 'shipped' (LR-B0L1J7, return started 21.07 18:27). Same broad rule as
  // analyzeShipment().returning.
  if (bg.includes("върната") || events.some((e) => RETURN_EVENT_TYPES.has(e?.destinationType ?? ""))) return "returned";
  if (raw.deliveryTime != null || raw.cdCollectedTime != null || bg === "доставена" || lastType === "client") return "delivered";
  if (raw.shortDeliveryStatus) return "in_transit";
  return "unknown";
}

// Persist a return (status → `returning`) with its auto-classification + the
// returning_at stamp (which makes it eligible for the cron's auto-restock later).
// Resilient: degrades to a bare status set, and to the legacy `returned` value if
// the enum migration hasn't been applied yet, so a return is never dropped.
async function markReturnedWithKind(sb: SupabaseClient, id: number, kind: ReturnKind, dwellDays: number | null): Promise<void> {
  const nowIso = new Date().toISOString();
  // never on a refused order (owner, 04.12.2026: "Отказана" stays "Отказана"); the caller only passes shipped ones anyway
  let { error } = await sb.from("orders").update({ status: "returning", returning_at: nowIso, return_kind: kind, return_dwell_days: dwellDays }).eq("id", id).neq("status", "cancelled");
  if (error && /returning|returning_at|return_kind|return_dwell_days|column|schema cache|enum|invalid input/i.test(error.message)) {
    ({ error } = await sb.from("orders").update({ status: "returning", returning_at: nowIso }).eq("id", id).neq("status", "cancelled"));
    if (error) ({ error } = await sb.from("orders").update({ status: "returned" }).eq("id", id).neq("status", "cancelled")); // pre-migration
  }
  if (error) console.error("[econt] mark returning error:", error.message);
}

// A returned piece goes back to stock ONLY when someone has checked it (owner 12.12.2026): "На рафта" puts back what the lines
// really took (heldLines), "Брак" puts nothing back; both are written to inventory_movements (lib/stock-ledger.ts).
async function returnDecisionItems(sb: SupabaseClient, items: unknown, decision: ReturnDecision, ref: string | null, actor: string): Promise<void> {
  const lines = heldLines(items);
  if (!lines.length) return;
  if (decision === "scrap") { await noteStock(sb, lines, { reason: "return_scrap", ref, actor }); return; }
  const error = await restockStock(sb, lines, { reason: "return_shelf", ref, actor });
  if (error) console.error("[econt] restock_wallet_stock error:", error);
  else await refreshStockPages(lines, "restocked");
}

// A returning parcel is "received back by us" once Econt sets a delivery time on
// the return leg (status "Върната и доставена към подател", final event "client").
// Verified against real data: deliveryTime is null while it is still travelling.
function returnReceivedMs(raw: RawStatus): number | null {
  const t = raw.deliveryTime ?? raw.cdCollectedTime ?? null;
  return t != null ? Number(t) : null;
}

// Atomic `returning` → `restocked` transition + leather +1. IDEMPOTENT: the
// UPDATE only fires while status='returning' AND restocked_at IS NULL, so the
// cron and the button can never double-count (whoever claims the row first wins;
// the loser's UPDATE matches nothing). tsISO = Econt receipt time (cron) or now
// (button). The status change is audited by the DB trigger (changed_by = null
// for the cron/service role, = the admin's uid for the button); restocked_source
// records cron/button explicitly.
export type ReturnDecision = "shelf" | "scrap";

/** Econt has the returned parcel back at our office: "Върната - чака проверка". Once (the claim on return_received_at). */
export async function markReturnReceived(sb: SupabaseClient, orderId: number, tsISO: string): Promise<boolean> {
  const { data, error } = await sb.from("orders").update({ return_received_at: tsISO })
    .eq("id", orderId).eq("status", "returning").is("restocked_at", null).is("return_received_at", null).select("id");
  if (error) { console.error("[econt] return received mark error:", error.message); return false; }
  return !!data?.length;
}

/**
 * "На рафта" / "Брак" on a returned order (owner 12.12.2026). ONE conditional UPDATE claims it (status returning, not decided yet),
 * so two presses / two people can never count it twice; then each parcel is claimed once (lib/shipments.ts) and its lines are put
 * back ("На рафта") or only written to the history ("Брак"). restocked_source = shelf | scrap.
 */
export async function decideReturn(sb: SupabaseClient, orderId: number, decision: ReturnDecision, actor: string): Promise<"done" | "already"> {
  const nowIso = new Date().toISOString();
  const { data, error } = await sb
    .from("orders")
    .update({ status: "restocked", restocked_at: nowIso, restocked_source: decision })
    .eq("id", orderId).eq("status", "returning").is("restocked_at", null)
    .select("id, items, order_ref");
  if (error) { console.error("[econt] return decision claim error:", error.message); return "already"; }
  if (!data?.length) return "already"; // already decided, or no longer returning
  const row = data[0] as { items?: unknown; order_ref?: string | null };
  await restockOrderOnce(sb, orderId, row.items, (items) => returnDecisionItems(sb, items, decision, row.order_ref ?? null, actor));
  return "done";
}

/** The same for ONE parcel of a mixed order. */
export async function decideParcelReturn(sb: SupabaseClient, shipmentId: number, decision: ReturnDecision, actor: string): Promise<"done" | "already"> {
  const nowIso = new Date().toISOString();
  const { data, error } = await sb.from("order_shipments")
    .update({ status: "restocked", restocked_at: nowIso, return_decision: decision })
    .eq("id", shipmentId).eq("status", "returning").is("restocked_at", null).select("id, items, order_id");
  if (error) { console.error("[econt] parcel return decision error:", error.message); return "already"; }
  if (!data?.length) return "already";
  const row = data[0] as { items?: unknown; order_id: number };
  const { data: o } = await sb.from("orders").select("order_ref").eq("id", row.order_id).maybeSingle();
  const ref = (o as { order_ref?: string | null } | null)?.order_ref ?? null;
  await returnDecisionItems(sb, row.items, decision, ref, actor);
  return "done";
}

// Backfill return_kind for orders already marked returned but not yet classified
// (e.g. the 2 historical returns, or manual markReturned).
export async function classifyExistingReturns(sb: SupabaseClient): Promise<number> {
  const { data } = await sb
    .from("orders")
    .select("id, tracking_number, return_kind, source_site")
    .in("status", ["returning", "returned"])
    .eq("is_international", false) // a Romanian AWB is never looked up at Econt
    .not("tracking_number", "is", null);
  const rows = ((data ?? []) as { id: number; tracking_number: string; return_kind: string | null; source_site?: string | null }[])
    .filter((o) => !o.return_kind);
  if (!rows.length) return 0;
  const rawMap = await getRawStatusesFor(rows);
  let done = 0;
  for (const o of rows) {
    const raw = rawMap.get(String(o.tracking_number).replace(/\s+/g, ""));
    if (!raw) continue;
    const { kind, dwellDays } = classifyReturn(raw);
    await markReturnedWithKind(sb, o.id, kind, dwellDays);
    done++;
  }
  return done;
}

// Econt is asked at most this many numbers per call (owner, 02.12.2026). A batch Econt cannot answer whole (a malformed number in it,
// e.g. "1080157470566." or "нямадоставка", or simply too many at once) came back with holes, so those orders were never moved to
// delivered / returned. Now: numbers are cleaned to digits, malformed ones are not sent, and every number a batch did not answer is
// asked once more on its own. Every caller goes through getRawStatuses; the map also answers under the caller's original spelling.
export const ECONT_STATUS_BATCH = 20;
const MAX_SINGLE_RETRIES = 80;
const awbDigits = (a: string) => String(a).replace(/\D/g, "");
const plausibleAwb = (d: string) => /^\d{10,14}$/.test(d);

async function statusesOf(nums: string[], sourceSite?: string | null): Promise<Map<string, RawStatus>> {
  const map = new Map<string, RawStatus>();
  try {
    const data = (await getShipmentStatusesRaw(nums, sourceSite)) as { shipmentStatuses?: Array<{ status: RawStatus | null }> };
    for (const x of data.shipmentStatuses ?? []) {
      const num = x.status?.shipmentNumber;
      if (x.status && num) map.set(awbDigits(String(num)), x.status);
    }
  } catch (e) { console.error("[econt] statuses call failed:", nums.length, e instanceof Error ? e.message : e); }
  return map;
}

// awb → raw status object, for the cron / tracking page. Any number of AWBs: asked ECONT_STATUS_BATCH at a time.
export async function getRawStatuses(awbs: string[], sourceSite?: string | null): Promise<Map<string, RawStatus>> {
  const byDigits = new Map<string, string[]>();   // cleaned number -> the spellings the caller used
  for (const a of awbs) {
    const d = awbDigits(a);
    if (!plausibleAwb(d)) continue;
    byDigits.set(d, [...(byDigits.get(d) ?? []), String(a)]);
  }
  const nums = [...byDigits.keys()];
  const found = new Map<string, RawStatus>();
  for (let i = 0; i < nums.length; i += ECONT_STATUS_BATCH) for (const [k, v] of await statusesOf(nums.slice(i, i + ECONT_STATUS_BATCH), sourceSite)) found.set(k, v);
  const missing = nums.filter((n) => !found.has(n)).slice(0, MAX_SINGLE_RETRIES);
  for (const n of missing) for (const [k, v] of await statusesOf([n], sourceSite)) found.set(k, v);
  const map = new Map<string, RawStatus>();
  for (const [d, st] of found) {
    map.set(d, st);
    for (const orig of byDigits.get(d) ?? []) { map.set(orig, st); map.set(orig.replace(/\s+/g, ""), st); }
  }
  return map;
}

/** Statuses for orders that may belong to different Econt accounts (ours / chronobg): each AWB is asked with ITS account.
 *  An account whose credentials are missing is skipped (its AWBs stay unknown) instead of being asked with the wrong login. */
export async function getRawStatusesFor(rows: Array<{ tracking_number?: string | null; source_site?: string | null }>): Promise<Map<string, RawStatus>> {
  const byAccount = new Map<string, string[]>();
  for (const r of rows) {
    const awb = String(r.tracking_number ?? "").replace(/\s+/g, "");
    if (!awb) continue;
    const acc = econtAccountOf(r.source_site);
    byAccount.set(acc, [...(byAccount.get(acc) ?? []), awb]);
  }
  const out = new Map<string, RawStatus>();
  for (const [acc, awbs] of byAccount) {
    if (!getEcontAuth(acc).available) { console.warn(`[econt] no credentials for account ${acc}: ${awbs.length} AWB(s) not checked`); continue; }
    const uniq = [...new Set(awbs)];
    for (const [k, v] of await getRawStatuses(uniq, acc)) out.set(k, v);   // batched inside (ECONT_STATUS_BATCH)
  }
  return out;
}

// Check "върната" BEFORE "доставена": a returned parcel reads "Върната и
// доставена към подател" — it contains both words, but it's a return.
export function classify(s: EcontStatus): EcontVerdict {
  const bg = (s.shortDeliveryStatus ?? "").toLowerCase();
  const en = (s.shortDeliveryStatusEn ?? "").toLowerCase();
  if (bg.includes("върната") || en.includes("returned")) return "returned";
  if (s.deliveryTime != null || bg === "доставена" || en === "delivered") return "delivered";
  if (s.shortDeliveryStatus) return "in_transit";
  return "unknown";
}

export type ReconcileResult = {
  checked: number;
  completed: number;
  returned: number;
  restocked: number;
  details: Array<{ id: number; awb: string; status: string; verdict: EcontVerdict }>;
};

// Reads shipped orders via the given client, asks Econt, and transitions:
//   delivered → completed (completed_source='econt' — Econt-confirmed, not manual)
//   returned  → returned
// Works with either an authenticated (manual button) or service-role (cron) client.
export async function reconcileShippedOrders(sb: SupabaseClient): Promise<ReconcileResult> {
  const { data, error } = await sb
    .from("orders")
    .select("id, tracking_number, source_site")
    .eq("status", "shipped")
    .eq("is_international", false) // Romanian orders ship with another courier: never look them up at Econt
    .not("tracking_number", "is", null);
  if (error) throw new Error(error.message);

  // A MIXED order (two parcels, lib/shipments.ts) is followed per parcel by reconcileParcels below, never by its one order-level
  // number: delivered / returned / restocked are each parcel's own, and a return puts back only THAT parcel's lines.
  const multi = await multiParcelOrders(sb);
  const list = ((data ?? []) as Array<{ id: number; tracking_number: string; source_site?: string | null }>).filter((o) => !multi.has(o.id));
  const now = new Date().toISOString();
  let completed = 0, returned = 0, restocked = 0;
  const details: ReconcileResult["details"] = [];

  // Pass 1: shipped → completed (delivered) / returning (coming back).
  if (list.length) {
    const rawMap = await getRawStatusesFor(list);
    for (const o of list) {
      const awb = String(o.tracking_number).replace(/\s+/g, "");
      const raw = rawMap.get(awb);
      const verdict: EcontVerdict = raw ? rawVerdict(raw) : "unknown";
      details.push({ id: o.id, awb, status: raw?.shortDeliveryStatus ?? "—", verdict });

      if (verdict === "delivered") {
        // completed_at = when Econt actually delivered it (deliveryTime, else when the COD was collected), not when this cron ran:
        // the Оборот tab buckets months by completed_at, so a parcel delivered on the 31st must not land in the next month (14.11.2026).
        const deliveredMs = raw ? (raw.deliveryTime ?? raw.cdCollectedTime ?? null) : null;
        const completedAt = deliveredMs != null && Number(deliveredMs) > 0 && Number(deliveredMs) <= Date.now() ? new Date(Number(deliveredMs)).toISOString() : now;
        await sb.from("orders").update({ status: "completed", completed_at: completedAt, completed_source: "econt" }).eq("id", o.id).eq("status", "shipped");
        await mirrorOnlyParcel(sb, o.id, { status: "delivered", delivered_at: completedAt });
        completed++;
      } else if (verdict === "returned" && raw) {
        const { kind, dwellDays } = classifyReturn(raw);
        await markReturnedWithKind(sb, o.id, kind, dwellDays);
        await mirrorOnlyParcel(sb, o.id, { status: "returning", return_kind: kind });
        returned++;
      }
    }
  }

  // Pass 2: returning → restocked once Econt confirms we received it back. Only
  // returns the system started tracking (returning_at set) auto-restock; the
  // legacy 14 (returning_at NULL) are left for Koko's button. Resilient to a
  // pre-migration schema (missing column → query errors → pass skipped).
  const ret = await sb
    .from("orders")
    .select("id, tracking_number, source_site")
    .eq("status", "returning")
    .eq("is_international", false)
    .not("returning_at", "is", null)
    .is("restocked_at", null)
    .is("return_received_at", null)
    .not("tracking_number", "is", null);
  if (!ret.error && ret.data?.length) {
    const retList = (ret.data as Array<{ id: number; tracking_number: string; source_site?: string | null }>).filter((o) => !multi.has(o.id));
    const retRaw = await getRawStatusesFor(retList);
    for (const o of retList) {
      const raw = retRaw.get(String(o.tracking_number).replace(/\s+/g, ""));
      if (!raw) continue;
      const receivedMs = returnReceivedMs(raw);
      if (receivedMs == null) continue; // still travelling back
      // Owner 12.12.2026: NOT back in stock automatically any more. Econt has it back -> "Върната - чака проверка"; the stock
      // moves only when someone checks the piece: "На рафта" (+units) or "Брак" (nothing back) - decideReturn() below.
      if (await markReturnReceived(sb, o.id, new Date(receivedMs).toISOString())) {
        restocked++;
        await mirrorOnlyParcel(sb, o.id, { return_received_at: new Date(receivedMs).toISOString() });
      }
    }
  }

  const p = await reconcileParcels(sb).catch((e) => { console.error("[econt] parcels reconcile:", e instanceof Error ? e.message : e); return { checked: 0, completed: 0, returned: 0, restocked: 0, details: [] }; });
  return { checked: list.length + p.checked, completed: completed + p.completed, returned: returned + p.returned, restocked: restocked + p.restocked, details: [...details, ...p.details] };
}

// ── Tracking auto-fill (Method 2 — FIND, never create) ───────────────────────
// Pull my shipments from Econt (getMyAWB) and match them to confirmed orders
// that still have no tracking number, by phone + amount + date.

export type MyAWB = { shipmentNumber: string; receiverPhone: string; cdAmount: number; createdDate: number; status: string };

// Normalize a BG phone to its 9-digit core (drops +359 / leading 0 / spaces).
function normPhone(p: string): string {
  let d = (p || "").replace(/\D/g, "");
  if (d.startsWith("359")) d = d.slice(3);
  if (d.startsWith("0")) d = d.slice(1);
  return d;
}

export async function getMyAWB(dateFrom: string, dateTo: string, side = "sender", sourceSite?: string | null): Promise<MyAWB[]> {
  const auth = authHeader(sourceSite);
  const out: MyAWB[] = [];
  for (let page = 1; page <= 20; page++) {
    const r = await fetch(`${BASE}.getMyAWB.json`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: auth },
      body: JSON.stringify({ dateFrom, dateTo, page, side }),
      cache: "no-store",
    });
    const data = (await r.json()) as { results?: Array<Record<string, unknown>>; totalPages?: number };
    for (const x of data.results ?? []) {
      out.push({
        shipmentNumber: String(x.shipmentNumber ?? ""),
        receiverPhone: String(x.receiverPhone ?? ""),
        cdAmount: Number(x.cdAmount ?? 0),
        createdDate: Number(x.createdDate ?? 0),
        status: String(x.status ?? ""),
      });
    }
    if (page >= (data.totalPages ?? 1)) break;
  }
  return out;
}

/** Cash-on-delivery amount of one of OUR waybills (getMyAWB, sender side, from 2 days before `sinceMs` to tomorrow).
 *  null = the waybill is not found or Econt cannot be reached - the caller must treat that as "not verified". */
export async function econtCodAmount(awb: string, sinceMs: number, sourceSite?: string | null): Promise<number | null> {
  const n = (awb ?? "").replace(/\s+/g, "");
  if (!n) return null;
  const day = (d: number) => new Date(d).toISOString().slice(0, 10);
  try {
    const list = await getMyAWB(day(sinceMs - 2 * 86_400_000), day(Date.now() + 86_400_000), "sender", sourceSite);
    const hit = list.find((a) => a.shipmentNumber.replace(/\s+/g, "") === n);
    return hit ? hit.cdAmount : null;
  } catch {
    return null;
  }
}

export type MatchCandidate = { awb: string; cdAmount: number; status: string; createdDate: number };
export type MatchResult = {
  scanned: number;
  autoFilled: Array<{ orderId: number; ref: string | null; name: string | null; awb: string }>;
  pending: Array<{ orderId: number; ref: string | null; name: string | null; phone: string | null; total: number; candidates: MatchCandidate[] }>;
  // Confirmed orders with no Econt waybill for their phone in the last 14 days (or no phone at all): nothing to match yet.
  unmatched: Array<{ orderId: number; ref: string | null; name: string | null; phone: string | null }>;
};

export async function matchTrackingNumbers(sb: SupabaseClient, opts: { group?: ShipGroupKey } = {}): Promise<MatchResult> {
  // payment_method is read when the card-payment migration has run; before it every order is cash on delivery.
  let ordersRes: { data: unknown; error: { message: string } | null } = await sb
    .from("orders")
    .select("*")   // * : source_site / econt_label_status exist only after their migrations
    .eq("status", "confirmed")
    .eq("is_international", false)
    .is("tracking_number", null);
  if (ordersRes.error && /payment_method/.test(ordersRes.error.message)) {
    ordersRes = await sb.from("orders").select("id, order_ref, name, phone, total, subtotal, created_at").eq("status", "confirmed").eq("is_international", false).is("tracking_number", null);
  }
  if (ordersRes.error) throw new Error(ordersRes.error.message);
  // An order with a label made from the panel (lib/econt-shipping.ts) already knows its AWB: it is never matched by phone
  // (promoteAcceptedLabels moves it to shipped once Econt has the parcel).
  const orders = ((ordersRes.data ?? []) as unknown as Array<{ id: number; order_ref: string | null; name: string | null; phone: string | null; total: number | null; subtotal: number | null; created_at: string; payment_method?: string | null; payment_status?: string | null; stripe_payment_intent?: string | null; source_site?: string | null; econt_shipment_number?: string | null }>)
    .filter((o) => !o.econt_shipment_number)
    // scope (01.12.2026): a person only ever sees the orders he has a parcel in
    .filter((o) => !opts.group || orderGroups(o as SplitOrder).includes(opts.group));
  // parcels with a panel label are never matched by phone either
  let labelled = new Set<number>();
  const shipRows = await sb.from("order_shipments").select("order_id, econt_shipment_number, tracking_number, econt_label_status").in("order_id", orders.map((o) => o.id).slice(0, 1000));
  if (!shipRows.error) labelled = new Set((shipRows.data ?? []).filter((r) => (r as { econt_label_status?: string }).econt_label_status === "created" || (r as { tracking_number?: string }).tracking_number).map((r) => Number((r as { order_id: number }).order_id)));
  const ordersLeft = orders.filter((o) => !labelled.has(o.id));
  orders.length = 0; orders.push(...ordersLeft);
  if (!orders.length) return { scanned: 0, autoFilled: [], pending: [], unmatched: [] };

  // AWBs already assigned anywhere → never reuse.
  const { data: usedData } = await sb.from("orders").select("tracking_number").not("tracking_number", "is", null);
  const usedAwbs = new Set((usedData ?? []).map((r) => String((r as { tracking_number: unknown }).tracking_number).replace(/\s+/g, "")));
  const { data: labelData, error: labelErr } = await sb.from("orders").select("econt_shipment_number").not("econt_shipment_number", "is", null);
  if (!labelErr) for (const r of labelData ?? []) usedAwbs.add(String((r as { econt_shipment_number: unknown }).econt_shipment_number).replace(/\s+/g, ""));
  const { data: shipAwbs, error: shipAwbErr } = await sb.from("order_shipments").select("econt_shipment_number, tracking_number");
  if (!shipAwbErr) for (const r of (shipAwbs ?? []) as { econt_shipment_number?: string | null; tracking_number?: string | null }[]) {
    for (const v of [r.econt_shipment_number, r.tracking_number]) if (v) usedAwbs.add(String(v).replace(/\s+/g, ""));
  }

  const now = Date.now();
  const day = (d: number) => new Date(d).toISOString().slice(0, 10);
  // Each order is matched only against the waybills of ITS Econt account (ours / chronobg).
  const byPhoneOf = new Map<string, Map<string, MyAWB[]>>();
  for (const acc of new Set(orders.map((o) => econtAccountOf(o.source_site)))) {
    const byPhone = new Map<string, MyAWB[]>();
    byPhoneOf.set(acc, byPhone);
    if (!getEcontAuth(acc).available) continue;
    const awbs = await getMyAWB(day(now - 14 * 86_400_000), day(now + 86_400_000), "sender", acc);
    for (const a of awbs) {
      if (usedAwbs.has(a.shipmentNumber)) continue;
      const p = normPhone(a.receiverPhone);
      if (!p) continue;
      const arr = byPhone.get(p) ?? [];
      arr.push(a);
      byPhone.set(p, arr);
    }
  }

  const autoFilled: MatchResult["autoFilled"] = [];
  const pending: MatchResult["pending"] = [];
  const unmatched: MatchResult["unmatched"] = [];
  const claimed = new Set<string>();

  for (const o of orders) {
    const p = normPhone(o.phone ?? "");
    const unmatchedRow = { orderId: o.id, ref: o.order_ref, name: o.name, phone: o.phone };
    if (!p) { unmatched.push(unmatchedRow); continue; }
    const orderCreated = new Date(o.created_at).getTime();
    const cands = (byPhoneOf.get(econtAccountOf(o.source_site))?.get(p) ?? []).filter(
      (a) => !claimed.has(a.shipmentNumber) && a.createdDate >= orderCreated - 12 * 3_600_000,
    );
    if (!cands.length) { unmatched.push(unmatchedRow); continue; }

    const total = Number(o.total ?? 0);
    const subtotal = Number(o.subtotal ?? 0);
    // A card order is already paid: its waybill must collect NOTHING (cash on delivery 0), not the order total.
    // A card order WITHOUT a paid payment is never auto-filled (inconsistent data: a person must look at it).
    const paidByCard = hasCardMoney(o);
    const amountOk = (v: number) => paidByCard ? Math.abs(v) <= 0.01 : Math.abs(v - total) <= 2 || (subtotal > 0 && Math.abs(v - subtotal) <= 2);

    // A MIXED order ships as two parcels (two waybills, one phone): never guessed, a person picks per parcel.
    const mixedOrder = isMixedOrder(o as SplitOrder);
    if (!mixedOrder && cands.length === 1 && !cardMoneyMissing({ ...o, status: "confirmed" }) && amountOk(cands[0].cdAmount)) {
      const awb = cands[0].shipmentNumber;
      claimed.add(awb);
      // Owner 05.12.2026: a label found by phone is NOT "Изпратена" yet (LR-R56QPN3B: label made 01.12, never handed over, shown
      // as sent). It goes on the order's one parcel like a typed-in waybill (created + printed, Econt's app printed it); the
      // order stays "За изпълнение" and promoteAcceptedLabels moves it once Econt has physically taken the parcel.
      if (await linkFoundWaybill(sb, o, awb)) autoFilled.push({ orderId: o.id, ref: o.order_ref, name: o.name, awb });
    } else {
      pending.push({
        orderId: o.id, ref: o.order_ref, name: o.name, phone: o.phone, total,
        candidates: cands.map((a) => ({ awb: a.shipmentNumber, cdAmount: a.cdAmount, status: a.status, createdDate: a.createdDate })),
      });
    }
  }
  return { scanned: orders.length, autoFilled, pending, unmatched };
}

/** A waybill found in Econt by the customer's phone -> the order's ONE parcel (still to ship, no label of its own) gets it as
 *  created + printed; nothing is marked sent here. false = no such parcel (mixed, already labelled, already moved). */
export async function linkFoundWaybill(sb: SupabaseClient, o: { id: number } & Record<string, unknown>, awb: string): Promise<boolean> {
  const { ensureShipments } = await import("./shipments");
  const rows = await ensureShipments(sb, o as Parameters<typeof ensureShipments>[1]).catch(() => []);
  if (rows.length !== 1) return false;
  const now = new Date().toISOString();
  const { data } = await sb.from("order_shipments")
    .update({ econt_shipment_number: awb, econt_label_status: "created", econt_label_error: null, econt_label_pdf_url: null, econt_label_created_at: now, printed_at: now })
    .eq("id", rows[0].id).eq("status", "pending").in("econt_label_status", ["none", "error", "cancelled", "pending"]).select("id");
  if (!data?.length) return false;
  const { count } = await sb.from("order_status_log").select("order_id", { count: "exact", head: true }).eq("order_id", o.id);
  await sb.from("order_status_log").insert({ order_id: o.id, old_status: "товарителница", new_status: `намерена в Еконт по телефона: № ${awb} (става „Изпратена“, когато Еконт приеме пратката)`,
    changed_by: null, changed_by_email: "система", change_number: (count ?? 0) + 1 });
  return true;
}

/** A one-parcel order got its waybill by hand (phone match / typed in): its parcel row follows (table missing = nothing to do). */
export async function markOnlyParcelShipped(sb: SupabaseClient, orderId: number, awb: string): Promise<void> {
  const { data, error } = await sb.from("order_shipments").select("id, status").eq("order_id", orderId);
  if (error) return;
  const rows = (data ?? []) as { id: number; status: string }[];
  if (rows.length > 1) return;   // a mixed order: per parcel, never the whole order's number on both
  // no row yet: ensureShipments makes it from the order (status + tracking) the first time a screen needs it
  if (rows.length === 1) await sb.from("order_shipments").update({ status: "shipped", tracking_number: awb, shipped_at: new Date().toISOString() }).eq("id", rows[0].id).eq("status", "pending");
}

// ── Per parcel (order_shipments, 01.12.2026) ─────────────────────────────────

/** Orders that have TWO parcels (mixed): followed per parcel. Empty when the table is not there yet. */
async function multiParcelOrders(sb: SupabaseClient): Promise<Set<number>> {
  const { data, error } = await sb.from("order_shipments").select("order_id").eq("mixed", true);
  if (error) return new Set();
  return new Set((data ?? []).map((r) => Number((r as { order_id: number }).order_id)));
}

/** A one-parcel order changed at order level: its parcel row says the same (no row / no table = nothing to do). */
export async function mirrorOnlyParcel(sb: SupabaseClient, orderId: number, patch: Record<string, unknown>): Promise<void> {
  const { data, error } = await sb.from("order_shipments").select("id").eq("order_id", orderId);
  if (error || !data || data.length !== 1) return;
  await sb.from("order_shipments").update(patch).eq("id", (data[0] as { id: number }).id);
}

/**
 * The parcels of MIXED orders: shipped -> delivered / returning (with its return kind: uncollected / refused ...), returning ->
 * restocked once Econt has it back (ONLY that parcel's lines go back to stock, atomically: the claim on restocked_at). The order then
 * follows: every parcel delivered -> completed; nothing out any more and nothing delivered -> returning; otherwise it stays.
 */
export async function reconcileParcels(sb: SupabaseClient): Promise<ReconcileResult> {
  const { data, error } = await sb.from("order_shipments").select("id, order_id, status, tracking_number, items, ship_group")
    .eq("mixed", true).in("status", ["shipped", "returning"]).not("tracking_number", "is", null);
  if (error || !data?.length) return { checked: 0, completed: 0, returned: 0, restocked: 0, details: [] };
  const rows = data as { id: number; order_id: number; status: string; tracking_number: string; items: unknown }[];
  const { data: ords } = await sb.from("orders").select("id, source_site, is_international").in("id", [...new Set(rows.map((r) => r.order_id))]);
  const site = new Map(((ords ?? []) as { id: number; source_site?: string | null; is_international?: boolean | null }[]).filter((o) => !o.is_international).map((o) => [o.id, o.source_site ?? null]));
  const list = rows.filter((r) => site.has(r.order_id));
  const raw = await getRawStatusesFor(list.map((r) => ({ tracking_number: r.tracking_number, source_site: site.get(r.order_id) })));
  let completed = 0, returned = 0, restocked = 0;
  const details: ReconcileResult["details"] = [];
  const touched = new Set<number>();
  for (const r of list) {
    const awb = String(r.tracking_number).replace(/\s+/g, "");
    const st = raw.get(awb);
    if (!st) continue;
    if (r.status === "shipped") {
      const verdict = rawVerdict(st);
      details.push({ id: r.order_id, awb, status: st.shortDeliveryStatus ?? "—", verdict });
      if (verdict === "delivered") {
        const ms = st.deliveryTime ?? st.cdCollectedTime ?? null;
        await sb.from("order_shipments").update({ status: "delivered", delivered_at: ms ? new Date(Number(ms)).toISOString() : new Date().toISOString() }).eq("id", r.id).eq("status", "shipped");
        completed++; touched.add(r.order_id);
      } else if (verdict === "returned") {
        const { kind } = classifyReturn(st);
        await sb.from("order_shipments").update({ status: "returning", return_kind: kind }).eq("id", r.id).eq("status", "shipped");
        returned++; touched.add(r.order_id);
      }
    } else {
      const receivedMs = returnReceivedMs(st);
      if (receivedMs == null) continue;
      // back at our office: "чака проверка" (owner 12.12.2026) - the stock moves on "На рафта" / "Брак" (decideParcelReturn)
      const { data: claimed } = await sb.from("order_shipments").update({ return_received_at: new Date(receivedMs).toISOString() })
        .eq("id", r.id).eq("status", "returning").is("restocked_at", null).is("return_received_at", null).select("id");
      if (claimed?.length) { restocked++; touched.add(r.order_id); }
    }
  }
  for (const id of touched) await orderFromParcels(sb, id);
  return { checked: list.length, completed, returned, restocked, details };
}

async function orderFromParcels(sb: SupabaseClient, orderId: number): Promise<void> {
  const { data } = await sb.from("order_shipments").select("status").eq("order_id", orderId);
  const st = ((data ?? []) as { status: string }[]).map((x) => x.status).filter((x) => x !== "cancelled");
  if (!st.length || st.some((x) => x === "pending" || x === "shipped")) return;
  const now = new Date().toISOString();
  // nothing is out any more: a delivered parcel -> the order is completed (a returned other parcel shows as its own return in the
  // panel and puts back only its own lines); no parcel delivered -> the order is returning
  if (st.includes("delivered")) await sb.from("orders").update({ status: "completed", completed_at: now, completed_source: "econt" }).eq("id", orderId).in("status", ["shipped", "confirmed"]);
  else await sb.from("orders").update({ status: "returning", returning_at: now }).eq("id", orderId).eq("status", "shipped");
}
