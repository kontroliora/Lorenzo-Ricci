// "Пазач на пратките" (owner, 02.12.2026) - the server part: reads the orders, asks Econt (READ-ONLY: getMyAWB + getShipmentStatuses,
// 20 numbers per call), runs the pure checks (lib/shipment-guard.ts) and sends the OWNER one Telegram (TELEGRAM_CHAT_ID, the alert chat).
// It never changes an order, a parcel or a waybill. Its only writes: its own memory in health_status, rows "_sg:<problem>" (the "_" prefix
// is left untouched by the health checks and never shown in the health bar) + "_sg_run" (last run).
import type { SupabaseClient } from "@supabase/supabase-js";
import { getEcontAuth, getRawStatuses, analyzeShipment, type RawStatus } from "./econt";
import { sendTelegram } from "./telegram";
import { SITE_URL } from "./site";
import {
  findProblems, planNotifications, buildMessages, inHours, isDigestHour, digits, guarded, GUARD_DAYS, CHECK_TITLE,
  type GuardOrder, type GuardParcel, type GuardState, type GuardStatus, type GuardWaybill, type Problem,
} from "./shipment-guard";

const BASE = "https://ee.econt.com/services/Shipments/ShipmentService";
const D = 86_400_000;
const ORDER_COLS = "id, order_ref, name, phone, status, created_at, items, total, shipping_cost, source_site, payment_method, payment_status, paid_at, stripe_payment_intent, stripe_session_id, tracking_number, econt_shipment_number, shipped_at, excluded_from_stock, is_international";
const PARCEL_COLS = "id, order_id, ship_group, status, mixed, tracking_number, econt_shipment_number, econt_label_status, cod_amount, shipping_amount, shipped_at, econt_label_pdf_url, econt_label_error";

/** Every waybill of our account ("lr" = ECONT_USER) created in the window. Throws when Econt does not answer: never "no waybills". */
async function econtWaybills(now: number): Promise<GuardWaybill[]> {
  const auth = getEcontAuth("lorenzo-ricci");
  if (!auth.available) throw new Error("ECONT_USER / ECONT_PASS не са зададени");
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  // 14 days in one call timed out (25 s, 02.12.2026): asked one day at a time (dateFrom = that day, dateTo = the next; the overlap is
  // removed by number), 4 days at once, each call tried twice.
  const page1 = async (from: string, to: string, page: number) => {
    let last = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const r = await fetch(`${BASE}.getMyAWB.json`, {
          method: "POST", headers: { "Content-Type": "application/json", Authorization: auth.header },
          body: JSON.stringify({ dateFrom: from, dateTo: to, page, side: "sender" }), cache: "no-store", signal: AbortSignal.timeout(40_000),
        });
        const d = (await r.json().catch(() => null)) as { results?: Record<string, unknown>[]; totalPages?: number; type?: string; message?: string } | null;
        if (r.ok && d && !(typeof d.type === "string" && /^Ex/.test(d.type))) return d;
        last = `${r.status} ${String(d?.message ?? d?.type ?? "").slice(0, 160)}`;
      } catch (e) { last = e instanceof Error ? e.message : String(e); }
    }
    throw new Error(`Еконт getMyAWB ${from} стр. ${page}: ${last}`);
  };
  const days: string[] = [];
  for (let t = now - GUARD_DAYS * D; t <= now; t += D) days.push(day(t));
  const byAwb = new Map<string, GuardWaybill>();
  for (let i = 0; i < days.length; i += 4) {
    await Promise.all(days.slice(i, i + 4).map(async (from) => {
      const to = day(Date.parse(`${from}T12:00:00Z`) + D);
      for (let page = 1; page <= 40; page++) {
        const d = await page1(from, to, page);
        for (const x of d.results ?? []) {
          const awb = digits(x.shipmentNumber);
          if (!awb) continue;
          byAwb.set(awb, {
            awb, phone: String(x.receiverPhone ?? ""), name: x.receiverName == null ? null : String(x.receiverName),
            cod: Number(x.cdAmount ?? 0) || 0, createdMs: Number(x.createdDate ?? 0) || 0, statusText: String(x.status ?? ""),
          });
        }
        if (page >= (Number(d.totalPages) || 1)) break;
      }
    }));
  }
  return [...byAwb.values()];
}

/** Owner debug (dry route ?scan=day&p=...): READ-ONLY, all waybills of one day (every page) whose receiver phone ends in one of `cores`. */
export async function scanDay(day: string, cores: string[]): Promise<unknown> {
  const auth = getEcontAuth("lorenzo-ricci");
  const to = new Date(Date.parse(`${day}T12:00:00Z`) + D).toISOString().slice(0, 10);
  const want = new Set(cores);
  const hits: Record<string, unknown>[] = [];
  let total = 0, pages = 1;
  for (let page = 1; page <= pages && page <= 40; page++) {
    type Page = { results?: Record<string, unknown>[]; totalPages?: number };
    let d = null as Page | null;
    for (let attempt = 0; attempt < 2 && !d?.results; attempt++) {
      const r = await fetch(`${BASE}.getMyAWB.json`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: auth.header }, body: JSON.stringify({ dateFrom: day, dateTo: to, page, side: "sender" }), cache: "no-store", signal: AbortSignal.timeout(40_000) }).catch(() => null);
      d = r ? ((await r.json().catch(() => null)) as Page | null) : null;
    }
    if (!d?.results) return { day, error: `page ${page} failed` };
    pages = Number(d.totalPages) || 1;
    for (const x of d.results) {
      total++;
      const core = digits(x.receiverPhone).slice(-8);
      if (!cores.length || want.has(core)) {
        const { receiverAddress: _a, senderAddress: _s, ...rest } = x as Record<string, unknown>;
        hits.push(rest);
      }
    }
  }
  return { day, total, pages, hits };
}

/** Owner debug (dry route ?raw=1): one raw getMyAWB record of `day` + its raw getShipmentStatuses answer, to read Econt's field names. */
export async function rawSample(day: string, awb?: string | null): Promise<unknown> {
  const auth = getEcontAuth("lorenzo-ricci");
  const to = new Date(Date.parse(`${day}T12:00:00Z`) + D).toISOString().slice(0, 10);
  const r = await fetch(`${BASE}.getMyAWB.json`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: auth.header }, body: JSON.stringify({ dateFrom: day, dateTo: to, page: 1, side: "sender" }), cache: "no-store", signal: AbortSignal.timeout(40_000) });
  const d = (await r.json().catch(() => null)) as { results?: Record<string, unknown>[]; totalPages?: number } | null;
  const all = d?.results ?? [];
  const first = (awb ? all.find((x) => digits(x.shipmentNumber) === digits(awb)) : all[0]) ?? null;
  const zero = all.filter((x) => !(Number(x.cdAmount) > 0)).map((x) => ({ n: x.shipmentNumber, cd: x.cdAmount, keys: Object.keys(x).join(",") })).slice(0, 10);
  const num = first ? digits(first.shipmentNumber) : "";
  const st = num ? await fetch(`${BASE}.getShipmentStatuses.json`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: auth.header }, body: JSON.stringify({ shipmentNumbers: [num] }), cache: "no-store", signal: AbortSignal.timeout(25_000) }).then((x) => x.json()).catch((e) => String(e)) : null;
  return { totalPages: d?.totalPages, count: all.length, zero, first, status: st };
}

/** At the customer's office, not collected (check 12). Our account's tracking events say destinationType "office" (not
 *  "in_delivery_office" / "in_pickup_office", which analyzeShipment looks for, 04.12.2026): the first event AT the receiver's office
 *  code counts as the arrival too. */
export function pickupOf(raw: RawStatus, a: ReturnType<typeof analyzeShipment>, returned: boolean): GuardStatus["pickup"] {
  let arrived = a.arrivedAtFinalOfficeMs;
  const roc = raw.receiverOfficeCode == null ? null : String(raw.receiverOfficeCode);
  if (arrived == null && roc) {
    const e = (raw.trackingEvents ?? []).find((x) => x?.officeCode != null && String(x.officeCode) === roc && /office/i.test(String(x.destinationType ?? "")));
    arrived = e ? Number(e.time) || null : null;
  }
  const back = a.returning || returned;
  return { delivered: a.delivered, returning: back, atFinalOffice: arrived != null && !a.delivered && !back, arrivedAtFinalOfficeMs: arrived, officeName: a.officeName };
}

export const toStatus = (raw: RawStatus): GuardStatus => {
  const a = analyzeShipment(raw);
  const r = raw as RawStatus & { senderOfficeCode?: unknown; shortDeliveryStatusEn?: unknown; nextShipments?: { reason?: string }[] | null; shipmentDescription?: unknown };
  // Econt answers in English for this account ("Returning to sender"), analyzeShipment's text check is Bulgarian: both are read,
  // plus the return waybill Econt chains to it (nextShipments reason "return").
  const returned = a.returning || /return|върн/i.test(`${raw.shortDeliveryStatus ?? ""} ${r.shortDeliveryStatusEn ?? ""}`) || (r.nextShipments ?? []).some((n) => n?.reason === "return");
  return { accepted: raw.sendTime != null, finished: a.delivered || returned, returned, senderOffice: r.senderOfficeCode == null ? null : String(r.senderOfficeCode), text: raw.shortDeliveryStatus ?? null,
    pickup: pickupOf(raw, a, returned) };
};

async function chunked<T>(ids: (number | string)[], size: number, q: (part: (number | string)[]) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += size) {
    const { data, error } = await q(ids.slice(i, i + size));
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as T[]));
  }
  return out;
}

export async function loadGuardInput(sb: SupabaseClient, now = Date.now()) {
  const waybills = await econtWaybills(now);
  const since = new Date(now - 60 * D).toISOString();
  // PostgREST answers at most 1000 rows per request whatever .limit() says: read page by page (02.12.2026: the newest ~500 orders were
  // missing, so their waybills showed as "no order" and their "confirmed, no waybill" never fired).
  const paged = async (q: () => { range: (a: number, b: number) => PromiseLike<{ data: unknown; error: { message: string } | null }> }) => {
    const out: GuardOrder[] = [];
    for (let off = 0; off < 20_000; off += 1000) {
      const { data, error } = await q().range(off, off + 999);
      if (error) throw new Error(`orders: ${error.message}`);
      const rows = (data ?? []) as GuardOrder[];
      out.push(...rows);
      if (rows.length < 1000) break;
    }
    return out;
  };
  const a = await paged(() => sb.from("orders").select(ORDER_COLS).gte("created_at", since).order("id"));
  const b = await paged(() => sb.from("orders").select(ORDER_COLS).in("status", ["new", "confirmed", "shipped"]).lt("created_at", since).order("id"));
  const byId = new Map<number, GuardOrder>();
  for (const o of [...a, ...b]) byId.set(o.id, o);
  // the parcels of those orders + any parcel / order carrying one of the waybills (an older order)
  const awbs = [...new Set(waybills.map((w) => w.awb))];
  const extraP = await chunked<GuardParcel & { order_id: number }>(awbs, 100, (p) => sb.from("order_shipments").select(PARCEL_COLS).or(`tracking_number.in.(${p.join(",")}),econt_shipment_number.in.(${p.join(",")})`));
  const extraO = await chunked<GuardOrder>(awbs, 100, (p) => sb.from("orders").select(ORDER_COLS).or(`tracking_number.in.(${p.join(",")}),econt_shipment_number.in.(${p.join(",")})`));
  for (const o of extraO) byId.set(o.id, o);
  const missingIds = [...new Set(extraP.map((p) => p.order_id))].filter((id) => !byId.has(id));
  for (const o of await chunked<GuardOrder>(missingIds, 200, (p) => sb.from("orders").select(ORDER_COLS).in("id", p))) byId.set(o.id, o);
  const orders = [...byId.values()];
  const ids = orders.filter(guarded).map((o) => o.id);
  const parcelMap = new Map<number, GuardParcel>();
  for (const p of [...await chunked<GuardParcel & { id: number }>(ids, 200, (part) => sb.from("order_shipments").select(PARCEL_COLS).in("order_id", part)), ...extraP]) parcelMap.set((p as { id: number }).id, p);
  const parcels = [...parcelMap.values()];
  // when each confirmed order became "confirmed"
  const confirmed = orders.filter((o) => o.status === "confirmed").map((o) => o.id);
  const confirmedAt = new Map<number, number>();
  for (const r of await chunked<{ order_id: number; changed_at: string }>(confirmed, 200, (p) => sb.from("order_status_log").select("order_id, changed_at").eq("new_status", "confirmed").in("order_id", p))) {
    const t = Date.parse(r.changed_at);
    if (Number.isFinite(t) && t > (confirmedAt.get(r.order_id) ?? 0)) confirmedAt.set(r.order_id, t);
  }
  // Econt statuses (getRawStatuses asks 20 numbers per call): every waybill of the window + every parcel / order still "shipped"
  const shippedAwbs = [
    ...parcels.filter((p) => p.status === "shipped").map((p) => digits(p.tracking_number)),
    ...orders.filter((o) => o.status === "shipped" && guarded(o)).map((o) => digits(o.tracking_number)),
  ].filter(Boolean);
  const raw = await getRawStatuses([...new Set([...awbs, ...shippedAwbs])], "lorenzo-ricci");
  const statuses = new Map<string, GuardStatus>();
  for (const [k, v] of raw) if (/^\d+$/.test(k)) statuses.set(k, toStatus(v));
  return { now, waybills, orders, parcels, confirmedAt, statuses };
}

// ── memory (health_status "_sg:*") ──────────────────────────────────────────
const KEY = (k: string) => `_sg:${k}`;
type Row = { key: string; detail: string | null; checked_at?: string };

export async function readGuardState(sb: SupabaseClient): Promise<{ state: Map<string, GuardState>; lastRun: { at: string; detail: string | null } | null }> {
  const q = await sb.from("health_status").select("key, detail, checked_at").like("key", "_sg%");
  if (q.error) throw new Error(`health_status: ${q.error.message}`);
  const state = new Map<string, GuardState>();
  let lastRun: { at: string; detail: string | null } | null = null;
  for (const r of (q.data ?? []) as Row[]) {
    if (r.key === "_sg_run") { lastRun = { at: String(r.checked_at), detail: r.detail }; continue; }
    if (!r.key.startsWith("_sg:")) continue;
    try { state.set(r.key.slice(4), JSON.parse(r.detail ?? "") as GuardState); } catch { /* broken row: treated as new */ }
  }
  return { state, lastRun };
}

async function writeGuardState(sb: SupabaseClient, prev: Map<string, GuardState>, next: Map<string, GuardState>, summary: Record<string, unknown>) {
  const at = new Date().toISOString();
  const rows = [...next].map(([k, s]) => ({
    key: KEY(k), ok: true, title: `пазач: ${CHECK_TITLE[s.problem.check]}`, detail: JSON.stringify(s), checked_at: at,
    since: new Date(s.firstSeenMs).toISOString(), last_alerted_at: s.lastSentMs ? new Date(s.lastSentMs).toISOString() : null,
  }));
  rows.push({ key: "_sg_run", ok: true, title: "пазач на пратките: последна проверка", detail: JSON.stringify(summary).slice(0, 1500), checked_at: at, since: at, last_alerted_at: null });
  for (let i = 0; i < rows.length; i += 200) {
    const up = await sb.from("health_status").upsert(rows.slice(i, i + 200), { onConflict: "key" });
    if (up.error) throw new Error(`health_status upsert: ${up.error.message}`);
  }
  const gone = [...prev.keys()].filter((k) => !next.has(k)).map(KEY);
  for (let i = 0; i < gone.length; i += 200) await sb.from("health_status").delete().in("key", gone.slice(i, i + 200));
}

export type GuardRun = {
  ok: boolean; mode: string; skipped?: string; error?: string;
  waybills?: number; orders?: number; statuses?: number; problems?: Problem[]; byCheck?: Record<number, number>;
  sentUrgent?: number; sentDigest?: number; messages?: string[]; telegram?: { ok: boolean; error?: string }[];
};

/**
 * mode "cron":    08:00-20:00 Sofia only; urgent now, the rest at 09:00 / 18:00; Telegram to the owner; memory updated.
 * mode "refresh": the panel's "Провери сега": memory updated (the list), NOTHING sent (the cron still sends what is due).
 * mode "dry":     nothing written, nothing sent: returns the problems and the messages the cron WOULD send now.
 */
export async function runShipmentGuard(sb: SupabaseClient, mode: "cron" | "refresh" | "dry", opts: { now?: number; digest?: boolean } = {}): Promise<GuardRun> {
  const now = opts.now ?? Date.now();
  if (mode === "cron" && !inHours(now)) return { ok: true, mode, skipped: "извън 08:00-20:00" };
  let input;
  try { input = await loadGuardInput(sb, now); }
  catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error("[shipment-guard] load failed:", error);
    // nothing concluded, the problems' memory untouched; only the run row says it failed (shown on the panel page)
    if (mode !== "dry") await sb.from("health_status").upsert({ key: "_sg_run", ok: true, title: "пазач на пратките: последна проверка", detail: JSON.stringify({ mode, error }).slice(0, 1500), checked_at: new Date().toISOString(), since: null, last_alerted_at: null }, { onConflict: "key" });
    return { ok: false, mode, error };
  }
  const problems = findProblems(input);
  const { state: prev } = await readGuardState(sb);
  const plan = planNotifications(problems, prev, now, opts.digest ?? isDigestHour(now));
  const messages = buildMessages(plan.urgent, plan.digest, SITE_URL);
  const byCheck: Record<number, number> = {};
  for (const p of problems) byCheck[p.check] = (byCheck[p.check] ?? 0) + 1;
  const base = { ok: true, mode, waybills: input.waybills.length, orders: input.orders.length, statuses: input.statuses.size, problems: plan.visible, byCheck, sentUrgent: 0, sentDigest: 0 };
  if (mode === "dry") return { ...base, messages };

  const telegram: { ok: boolean; error?: string }[] = [];
  if (mode === "cron" && messages.length) {
    for (const m of messages) telegram.push(await sendTelegram(m));
    if (telegram.every((t) => t.ok)) for (const p of [...plan.urgent, ...plan.digest]) plan.state.get(p.key)!.lastSentMs = now;   // else: tried again next hour
    else console.error("[shipment-guard] telegram:", telegram);
  }
  const sentOk = telegram.length > 0 && telegram.every((t) => t.ok);
  await writeGuardState(sb, prev, plan.state, { mode, at: new Date(now).toISOString(), waybills: input.waybills.length, problems: problems.length, open: plan.visible.length, byCheck, sent: sentOk ? plan.urgent.length + plan.digest.length : 0 });
  console.log("[shipment-guard]", JSON.stringify({ mode, waybills: input.waybills.length, problems: problems.length, byCheck, urgent: plan.urgent.length, digest: plan.digest.length, telegram }));
  return { ...base, sentUrgent: sentOk ? plan.urgent.length : 0, sentDigest: sentOk ? plan.digest.length : 0, telegram };
}

/** The panel's "Решено": hides the problem until it changes (or goes away). Owner-gated by the caller. */
export async function resolveGuardProblem(sb: SupabaseClient, key: string): Promise<boolean> {
  const q = await sb.from("health_status").select("detail").eq("key", KEY(key)).maybeSingle();
  if (q.error || !q.data) return false;
  let s: GuardState;
  try { s = JSON.parse(String((q.data as { detail: string | null }).detail ?? "")) as GuardState; } catch { return false; }
  const up = await sb.from("health_status").update({ detail: JSON.stringify({ ...s, resolved: true }) }).eq("key", KEY(key));
  return !up.error;
}
