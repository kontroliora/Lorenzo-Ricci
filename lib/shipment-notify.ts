// Shared shipment-email passes, used by BOTH the daily cron and the "Обнови"
// admin action (so Email 1 goes out the moment tracking is reconciled, not up
// to 24h later). Every email is idempotent via the *_sent_at columns.
// mail-policy: shipment_shipped, shipment_reminder
import type { SupabaseClient } from "@supabase/supabase-js";
import { Resend } from "resend";
import { ORDER_REPLY_TO } from "@/lib/email-layout";
import { langOf, mayEmail } from "@/lib/mail-policy";
import { hasCardMoney } from "@/lib/payments";
import { getRawStatusesFor, analyzeShipment } from "./econt";
import { getOfficeList, type OfficeList } from "./econt-offices";
import { currentNameBg } from "./email-names";
import {
  buildShippedEmail, buildReminderOfficeEmail, buildReminderDoorEmail,
  shipmentSubjects, trackPageUrl, type ShipmentEmailData, type ShipmentItem,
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
  return {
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

// ── EMAIL 1 — ship confirmation. Sends for every shipped order that Econt has
// physically accepted (sendTime != null) and hasn't been emailed. NO weekday
// gate — transactional confirmations go out 7 days a week.
// Sent once: the order is CLAIMED (ship_email_sent_at set only while still NULL)
// before Resend is called, so the cron and the panel button running at the same
// moment can never both send. A failed send releases the claim for the next run.
export async function sendShipConfirmations(sb: SupabaseClient): Promise<{ sent: number; scanned: number }> {
  const resend = getResend();
  if (!resend) return { sent: 0, scanned: 0 };
  const { data, error } = await readOrders((cols) => sb.from("orders").select(cols)
    .eq("status", "shipped").eq("is_international", false)
    .not("tracking_number", "is", null).not("email", "is", null).neq("email", "")
    .is("ship_email_sent_at", null) as unknown as Q);
  if (error) throw new Error(error.message);
  const orders = (data ?? []) as OrderRow[];
  if (!orders.length) return { sent: 0, scanned: 0 };

  const statuses = await getRawStatusesFor(orders.map((o) => ({ tracking_number: clean(o.tracking_number), source_site: (o as { source_site?: string | null }).source_site })));
  const nowIso = new Date().toISOString();
  let sent = 0;
  for (const o of orders) {
    // Both e-mails of this file are the BULGARIAN template: never to a Romanian order (language from the reference/lang signals).
    if (!mayEmail("shipment_shipped", langOf(o), "bg")) continue;
    const raw = statuses.get(clean(o.tracking_number));
    if (!raw) continue;
    const a = analyzeShipment(raw);
    if (!a.accepted) continue;                                  // sendTime == null → the "prepared" trap
    if (a.returning || a.delivered) continue;                   // already heading back to sender / delivered → never send "on its way" (the LR-K2Y30V after-return bug)
    // A parcel already waiting at the destination office still gets it: with next-day delivery that is the usual state by the
    // time we look, and skipping it meant the customer never got the tracking number at all. The e-mail then says where it waits.

    const { data: claimed, error: claimErr } = await sb.from("orders").update({ ship_email_sent_at: nowIso })
      .eq("id", o.id).is("ship_email_sent_at", null).select("id");
    if (claimErr) { console.error("[ship] claim failed", o.id, claimErr.message); continue; }
    if (!claimed?.length) continue;                             // another run claimed (and sent) it first

    const d = a.atFinalOffice
      ? { ...toEmailData(o, clean(o.tracking_number), await officeText(a.finalOfficeCode, a.officeName)), atOffice: true }
      : toEmailData(o, clean(o.tracking_number));
    const { error: e } = await resend.emails.send({ from: FROM, to: [o.email!], replyTo: ORDER_REPLY_TO, subject: shipmentSubjects.shipped(d.ref), html: buildShippedEmail(d) });
    if (e) {
      console.error("[ship] email failed", o.id, e.message);
      const { error: relErr } = await sb.from("orders").update({ ship_email_sent_at: null }).eq("id", o.id).eq("ship_email_sent_at", nowIso);
      if (relErr) console.error("[ship] could not release the claim - order", o.id, "will NOT be retried:", relErr.message);
      continue;
    }
    const { error: saveErr } = await sb.from("orders").update({ shipped_at: a.shippedAtMs ? new Date(a.shippedAtMs).toISOString() : nowIso }).eq("id", o.id);
    if (saveErr) console.error("[ship] e-mail sent but shipped_at not saved", o.id, saveErr.message);
    sent++;
  }
  return { sent, scanned: orders.length };
}

// ── EMAIL 2 — single reminder. Weekday gating is the CALLER's job (the cron
// skips this on weekends; Email 1 above never does).
export async function sendReminders(sb: SupabaseClient): Promise<{ sent: number; scanned: number }> {
  const resend = getResend();
  if (!resend) return { sent: 0, scanned: 0 };
  const { data, error } = await readOrders((cols) => sb.from("orders").select(cols)
    .eq("status", "shipped").eq("is_international", false).not("tracking_number", "is", null).not("email", "is", null).neq("email", "")
    .is("reminder_sent_at", null) as unknown as Q);
  if (error) throw new Error(error.message);
  const orders = (data ?? []) as OrderRow[];
  if (!orders.length) return { sent: 0, scanned: 0 };

  const statuses = await getRawStatusesFor(orders.map((o) => ({ tracking_number: clean(o.tracking_number), source_site: (o as { source_site?: string | null }).source_site })));
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  let sent = 0;
  for (const o of orders) {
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
    if (a.delivered || a.returning || !a.atFinalOffice || !a.arrivedAtFinalOfficeMs) continue;
    if ((now - a.arrivedAtFinalOfficeMs) / DAY < MIN_DAYS_AT_OFFICE) continue;
    const officeCase = a.deliveryType === "office";
    const doorCase = a.deliveryType === "door" && a.deliveryAttemptCount > 0;
    if (!officeCase && !doorCase) continue;
    const d = toEmailData(o, clean(o.tracking_number), a.officeName);
    const html = doorCase ? buildReminderDoorEmail(d) : buildReminderOfficeEmail(d);
    const { error: e } = await resend.emails.send({ from: FROM, to: [o.email!], replyTo: ORDER_REPLY_TO, subject: shipmentSubjects.reminder(d.ref), html });
    if (e) { console.error("[reminder] email failed", o.id, e.message); continue; }
    await sb.from("orders").update({ reminder_sent_at: nowIso }).eq("id", o.id);
    sent++;
  }
  return { sent, scanned: orders.length };
}
