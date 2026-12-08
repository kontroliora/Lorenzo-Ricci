// Shared shipment-email passes, used by BOTH the daily cron and the "Обнови"
// admin action (so Email 1 goes out the moment tracking is reconciled, not up
// to 24h later). Every email is idempotent via the *_sent_at columns.
// mail-policy: shipment_shipped, shipment_reminder
import type { SupabaseClient } from "@supabase/supabase-js";
import { Resend } from "resend";
import { ORDER_REPLY_TO } from "@/lib/email-layout";
import { langOf, mayEmail } from "@/lib/mail-policy";
import { hasCardMoney } from "@/lib/payments";
import { getRawStatusesFor, analyzeShipment, waitingAtOffice } from "./econt";
import { getOfficeList, type OfficeList } from "./econt-offices";
import { currentNameBg } from "./email-names";
import { MAIN_SITE_FILTER, isMainSite } from "./source-site";
import {
  buildShippedEmail, buildReminderOfficeEmail, buildReminderDoorEmail,
  shipmentSubjects, trackPageUrl, partNoteOf, type ShipmentEmailData, type ShipmentItem,
} from "./shipment-emails";

const FROM = "Lorenzo Ricci <info@lorenzo-ricci.com>";
const DAY = 86_400_000;
const MIN_DAYS_AT_OFFICE = 4;

const clean = (s: unknown) => String(s ?? "").replace(/\s+/g, "");
function getResend(): Resend | null {
  const k = process.env.RESEND_API_KEY;
  return k ? new Resend(k) : null;
}

// No reminders on Sat/Sun (Europe/Sofia). Email 1 ignores this — see cron.
export function isWeekendSofia(now = Date.now()): boolean {
  const wd = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Sofia", weekday: "short" }).format(new Date(now));
  return wd === "Sat" || wd === "Sun";
}

type OrderRow = {
  id: number; order_ref: string | null; name: string | null; email: string | null;
  tracking_number: string | null; items: unknown; total: number | null; shipping_cost?: number | null;
  payment_method?: string | null; payment_status?: string | null; stripe_payment_intent?: string | null; // after supabase/stripe_payments.sql
};

export function toEmailData(o: OrderRow, awb: string, officeName = ""): ShipmentEmailData {
  const raw = Array.isArray(o.items) ? (o.items as Array<Record<string, unknown>>) : [];
  const items: ShipmentItem[] = raw.map((i) => {
    const gift = i.gift === true;
    const name = currentNameBg(i.slug, String(i.name ?? "Артикул")); // collection pieces: today's name
    return {
      // These emails keep a calm tone (no caps for emphasis): "ПОДАРЪК: X" reads "Подарък: X".
      name: gift ? `Подарък: ${name.replace(/^ПОДАРЪК:\s*/, "")}` : name,
      qty: Number(i.qty ?? i.quantity ?? 1) || 1,
      price: Number(i.price ?? 0) || 0,
      currency: String(i.currency ?? "€"),
      gift,
    };
  });
  // the discounts (1+1, set, promo code, card): the lines minus the goods (total - delivery). Shown as one row (audit 08.12.2026).
  const linesSum = items.filter((i) => !i.gift).reduce((t, i) => t + i.price * i.qty, 0);
  const goods = Math.max(0, (Number(o.total ?? 0) || 0) - (Number(o.shipping_cost ?? 0) || 0));
  const discount = Math.round((linesSum - goods) * 100) / 100;
  return {
    discount: discount > 0.009 ? discount.toFixed(2) : "",
    firstName: (o.name ?? "").trim().split(" ")[0] || "клиент",
    ref: o.order_ref ?? String(o.id),
    items,
    total: (Number(o.total ?? 0) || 0).toFixed(2),
    shipping: Number(o.shipping_cost ?? 0) > 0 ? Number(o.shipping_cost).toFixed(2) : "",
    currency: items[0]?.currency ?? "€",
    tracking: awb,
    trackUrl: trackPageUrl(awb),
    officeName,
    // Same rule as the courier guard: any Stripe money on the order (card order, or a COD order paid by card) = nothing to pay on delivery.
    paid: hasCardMoney(o),
  };
}

const SELECT = "id, order_ref, name, email, tracking_number, items, total, shipping_cost";
// Card orders: the e-mails say "paid by card". The columns exist once stripe_payments.sql has run; until then the old select is used.
const SELECT_PAID = `${SELECT}, payment_method, payment_status, stripe_payment_intent, source_site`;   // source_site: which Econt account to ask
type Q = { eq: (c: string, v: unknown) => Q; neq: (c: string, v: unknown) => Q; not: (c: string, op: string, v: unknown) => Q; is: (c: string, v: unknown) => Q } & PromiseLike<{ data: unknown; error: { message: string } | null }>;
async function readOrders(build: (cols: string) => Q): Promise<{ data: unknown; error: { message: string } | null }> {
  const res = await build(SELECT_PAID);
  return res.error && /payment_(method|status)|stripe_payment_intent|source_site/.test(res.error.message) ? build(SELECT) : res;
}

// "name, address" of the Econt office holding the parcel, from Econt's office list (cached a day); just the name when the list
// is unavailable or doesn't know the code.
async function officeText(code: string | null, name: string): Promise<string> {
  if (!code) return name;
  const list: OfficeList | null = await getOfficeList().catch(() => null);
  const office = list?.offices.find((x) => x.c === code);
  if (!office) return name;
  return [office.n, office.a].filter(Boolean).join(", ");
}

// ── Who an e-mail is about: the ORDER (an order without parcel rows: before supabase/order_shipments.sql, or never split) or ONE
// PARCEL of it (order_shipments, 01.12.2026). A mixed order has two parcels with two AWBs: each gets its own Email 1 / Email 2 with
// its own tracking number, lines and amount. The claim / release / done columns are those of the target's own table.
type Target = { o: OrderRow & { source_site?: string | null }; table: "orders" | "order_shipments"; id: number; partNote?: string };
type ParcelDb = { id: number; order_id: number; ship_group: string; items: unknown; goods_amount: number | string; shipping_amount: number | string; cod_amount: number | string; mixed: boolean; tracking_number: string | null };

/** Order ids (of `ids`) that have parcel rows; null = the table is not there yet (then every order is its own target). */
async function ordersWithParcels(sb: SupabaseClient, ids: number[]): Promise<Set<number> | null> {
  if (!ids.length) return new Set();
  const { data, error } = await sb.from("order_shipments").select("order_id").in("order_id", ids);
  if (error) return null;
  return new Set((data ?? []).map((r) => Number((r as { order_id: number }).order_id)));
}

/** Parcels (shipped, with an AWB, not yet e-mailed in `sentCol`) as targets carrying their own lines and amount. */
async function parcelTargets(sb: SupabaseClient, sentCol: "ship_email_sent_at" | "uncollected_email_sent_at", orderSentCol: "ship_email_sent_at" | "reminder_sent_at"): Promise<Target[]> {
  const { data, error } = await sb.from("order_shipments").select("id, order_id, ship_group, items, goods_amount, shipping_amount, cod_amount, mixed, tracking_number")
    .eq("status", "shipped").not("tracking_number", "is", null).is(sentCol, null);
  if (error || !data?.length) return [];
  const parcels = data as ParcelDb[];
  const { data: ords } = await sb.from("orders").select(`${SELECT_PAID}, ${orderSentCol}, is_international, ship_country, lang, status`).in("id", [...new Set(parcels.map((p) => p.order_id))]);
  const byId = new Map(((ords ?? []) as (OrderRow & Record<string, unknown>)[]).map((o) => [o.id, o]));
  const siblings = new Map<number, ParcelDb[]>();
  for (const p of parcels) siblings.set(p.order_id, [...(siblings.get(p.order_id) ?? []), p]);
  return parcels.flatMap((p) => {
    const o = byId.get(p.order_id);
    if (!o || !o.email || o.is_international || !isMainSite(o as { source_site?: string | null })) return [];   // a CHRONOBG parcel never gets Lorenzo Ricci's e-mail
    if (!p.mixed && o[orderSentCol]) return [];          // a one-parcel order already e-mailed the old (order-level) way
    if (o.status !== "shipped" && o.status !== "confirmed") return [];   // order cancelled / returned / completed: no shipment e-mail for its parcel
    const paid = hasCardMoney(o);
    const value = Number(p.goods_amount) + Number(p.shipping_amount);
    return [{
      o: { ...o, tracking_number: p.tracking_number, items: p.items, total: paid ? value : Number(p.cod_amount), shipping_cost: Number(p.shipping_amount) },
      table: "order_shipments" as const, id: p.id,
      ...(p.mixed ? { partNote: partNoteOf(p.ship_group === "partner" ? 2 : 1) } : {}),
    }];
  });
}

// ── EMAIL 1 — ship confirmation. Sends for every shipped order / parcel that Econt has
// physically accepted (sendTime != null) and hasn't been emailed. NO weekday
// gate — transactional confirmations go out 7 days a week.
// Sent once: the target is CLAIMED (ship_email_sent_at set only while still NULL)
// before Resend is called, so the cron and the panel button running at the same
// moment can never both send. A failed send releases the claim for the next run.
export async function sendShipConfirmations(sb: SupabaseClient): Promise<{ sent: number; scanned: number }> {
  const resend = getResend();
  if (!resend) return { sent: 0, scanned: 0 };
  const { data, error } = await readOrders((cols) => sb.from("orders").select(cols)
    .eq("status", "shipped").eq("is_international", false)
    .not("tracking_number", "is", null).not("email", "is", null).neq("email", "")
    .or(MAIN_SITE_FILTER)   // Lorenzo Ricci's e-mail: never to a CHRONOBG (or any other storefront's) customer
    .is("ship_email_sent_at", null) as unknown as Q);
  if (error) throw new Error(error.message);
  const orderRows = (data ?? []) as OrderRow[];
  const split = await ordersWithParcels(sb, orderRows.map((o) => o.id));
  const targets: Target[] = [
    ...orderRows.filter((o) => !split?.has(o.id)).map((o) => ({ o, table: "orders" as const, id: o.id })),
    ...(split ? await parcelTargets(sb, "ship_email_sent_at", "ship_email_sent_at") : []),
  ];
  if (!targets.length) return { sent: 0, scanned: 0 };

  const statuses = await getRawStatusesFor(targets.map((t) => ({ tracking_number: clean(t.o.tracking_number), source_site: t.o.source_site })));
  const nowIso = new Date().toISOString();
  let sent = 0;
  for (const t of targets) {
    const o = t.o;
    // Both e-mails of this file are the BULGARIAN template: never to a Romanian order (language from the reference/lang signals).
    if (!mayEmail("shipment_shipped", langOf(o), "bg")) continue;
    const raw = statuses.get(clean(o.tracking_number));
    if (!raw) continue;
    const a = analyzeShipment(raw);
    if (!a.accepted) continue;                                  // sendTime == null → the "prepared" trap
    if (a.returning || a.delivered) continue;                   // already heading back to sender / delivered → never send "on its way" (the LR-K2Y30V after-return bug)
    // A parcel already waiting at the destination office still gets it: with next-day delivery that is the usual state by the
    // time we look, and skipping it meant the customer never got the tracking number at all. The e-mail then says where it waits.

    const { data: claimed, error: claimErr } = await sb.from(t.table).update({ ship_email_sent_at: nowIso })
      .eq("id", t.id).is("ship_email_sent_at", null).select("id");
    if (claimErr) { console.error("[ship] claim failed", t.table, t.id, claimErr.message); continue; }
    if (!claimed?.length) continue;                             // another run claimed (and sent) it first

    const base = a.atFinalOffice
      ? { ...toEmailData(o, clean(o.tracking_number), await officeText(a.finalOfficeCode, a.officeName)), atOffice: true }
      : toEmailData(o, clean(o.tracking_number));
    const d = t.partNote ? { ...base, partNote: t.partNote } : base;
    const { error: e } = await resend.emails.send({ from: FROM, to: [o.email!], replyTo: ORDER_REPLY_TO, subject: shipmentSubjects.shipped(d.ref), html: buildShippedEmail(d) });
    if (e) {
      console.error("[ship] email failed", t.table, t.id, e.message);
      const { error: relErr } = await sb.from(t.table).update({ ship_email_sent_at: null }).eq("id", t.id).eq("ship_email_sent_at", nowIso);
      if (relErr) console.error("[ship] could not release the claim -", t.table, t.id, "will NOT be retried:", relErr.message);
      continue;
    }
    const shippedAt = a.shippedAtMs ? new Date(a.shippedAtMs).toISOString() : nowIso;
    const { error: saveErr } = await sb.from(t.table).update({ shipped_at: shippedAt }).eq("id", t.id);
    if (saveErr) console.error("[ship] e-mail sent but shipped_at not saved", t.table, t.id, saveErr.message);
    if (t.table === "order_shipments") await sb.from("orders").update({ shipped_at: shippedAt }).eq("id", o.id).is("shipped_at", null);
    sent++;
  }
  return { sent, scanned: targets.length };
}

// ── EMAIL 2 — single reminder (per parcel too). Weekday gating is the CALLER's job (the cron
// skips this on weekends; Email 1 above never does).
// Who counts as waiting (04.12.2026, owner: "само на такива, на които наистина пратката ги чака в офис"): waitingAtOffice() in
// lib/econt.ts - not delivered / collected / going back, and Econt's LATEST event is still at the customer's office. It also reads
// Econt's newer "office" events, which analyzeShipment's atFinalOffice misses (so these reminders had silently stopped).
// `dry`: nothing is claimed or sent; the list of who WOULD get it now is returned (ops route "reminders", to look before it goes).
export type ReminderPreview = { ref: string; parcel: string; email: string; tracking: string; office: string; days: number; kind: "office" | "door" };
export async function sendReminders(sb: SupabaseClient, opts: { dry?: boolean } = {}): Promise<{ sent: number; scanned: number; would?: ReminderPreview[] }> {
  const resend = getResend();
  if (!resend && !opts.dry) return { sent: 0, scanned: 0 };
  const { data, error } = await readOrders((cols) => sb.from("orders").select(cols)
    .eq("status", "shipped").eq("is_international", false).not("tracking_number", "is", null).not("email", "is", null).neq("email", "")
    .or(MAIN_SITE_FILTER)   // never to a CHRONOBG customer
    .is("reminder_sent_at", null) as unknown as Q);
  if (error) throw new Error(error.message);
  const orderRows = (data ?? []) as OrderRow[];
  const split = await ordersWithParcels(sb, orderRows.map((o) => o.id));
  const targets: Target[] = [
    ...orderRows.filter((o) => !split?.has(o.id)).map((o) => ({ o, table: "orders" as const, id: o.id })),
    ...(split ? await parcelTargets(sb, "uncollected_email_sent_at", "reminder_sent_at") : []),
  ];
  if (!targets.length) return { sent: 0, scanned: 0 };

  const statuses = await getRawStatusesFor(targets.map((t) => ({ tracking_number: clean(t.o.tracking_number), source_site: t.o.source_site })));
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  let sent = 0;
  const would: ReminderPreview[] = [];
  for (const t of targets) {
    const o = t.o;
    if (!mayEmail("shipment_reminder", langOf(o), "bg")) continue;
    const raw = statuses.get(clean(o.tracking_number));
    if (!raw) continue;
    const a = analyzeShipment(raw);
    if (a.finalOfficeSource === "door_fallback") {
      console.log("[reminder] door delivery: office arrival taken from the first pickup-office event after the failed attempt", o.id, clean(o.tracking_number), new Date(a.arrivedAtFinalOfficeMs!).toISOString(), a.officeName);
    } else if (a.finalOfficeSource === "door_no_data" && !a.delivered && !a.returning) {
      console.warn("[reminder] door delivery with a failed attempt but no pickup-office event after it - no reminder, check by hand", o.id, clean(o.tracking_number));
    }
    // `returning` (broad), not `returned` (text-only): a parcel that Econt has
    // already started sending back still reads "Връща се към подател" and still
    // looks "at the final office", so the narrow flag let a "your parcel is
    // waiting for you" reminder go out for a parcel travelling back to us.
    const wait = waitingAtOffice(raw, a);
    if (!wait) continue;
    if ((now - wait.sinceMs) / DAY < MIN_DAYS_AT_OFFICE) continue;
    const officeCase = a.deliveryType === "office";
    const doorCase = a.deliveryType === "door" && a.deliveryAttemptCount > 0;
    if (!officeCase && !doorCase) continue;
    const office = a.officeName || await officeText(wait.officeCode, "");
    if (opts.dry) {
      would.push({ ref: o.order_ref ?? String(o.id), parcel: `${t.table}:${t.id}`, email: String(o.email ?? "").replace(/^(.).*(@.*)$/, "$1…$2"), tracking: clean(o.tracking_number), office, days: Math.floor((now - wait.sinceMs) / DAY), kind: doorCase ? "door" : "office" });
      continue;
    }
    if (!resend) continue;
    const base = toEmailData(o, clean(o.tracking_number), office);
    const d = t.partNote ? { ...base, partNote: t.partNote } : base;
    const html = doorCase ? buildReminderDoorEmail(d) : buildReminderOfficeEmail(d);
    // claim first (as Email 1): the parcel / order column moves from NULL once, so two runs never both send
    const col = t.table === "orders" ? "reminder_sent_at" : "uncollected_email_sent_at";
    const { data: claimed } = await sb.from(t.table).update({ [col]: nowIso }).eq("id", t.id).is(col, null).select("id");
    if (!claimed?.length) continue;
    const { error: e } = await resend.emails.send({ from: FROM, to: [o.email!], replyTo: ORDER_REPLY_TO, subject: shipmentSubjects.reminder(d.ref), html });
    if (e) { console.error("[reminder] email failed", t.table, t.id, e.message); await sb.from(t.table).update({ [col]: null }).eq("id", t.id).eq(col, nowIso); continue; }
    sent++;
  }
  return opts.dry ? { sent: 0, scanned: targets.length, would } : { sent, scanned: targets.length };
}
