"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { restockOrderOnce, restockParcelOnce, readShipment, syncOrderFromShipments } from "@/lib/shipments";
import { markOnlyParcelShipped, mirrorOnlyParcel } from "@/lib/econt";
import { notifyPartnerOnce } from "@/lib/partner/email";
import { notifyKoko } from "@/lib/koko/email";
import { notifyCancelledMany, notifyOrderCancelled } from "@/lib/partner/cancel-notify";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminDb, getAdminSession } from "@/lib/supabase/admin-db";
import { applyOfMark } from "@/lib/partner/marks";
import { reconcileShippedOrders, matchTrackingNumbers, classifyExistingReturns, decideReturn as decideReturnTx, decideParcelReturn as decideParcelReturnTx, econtCodAmount, type MatchResult } from "@/lib/econt";
import { sendShipConfirmations } from "@/lib/shipment-notify";
import { RESERVING_STATUSES, isReturn, type OrderItem } from "@/lib/orders";
import { isRoOrder } from "@/lib/market";
import { sendRoPanelMail, type RoPanelMail } from "@/lib/ro/panel-mail";
import { getStripe } from "@/lib/stripe";
import { isPaidCard, hasCardMoney, cardMoneyMissing } from "@/lib/payments";
import { refundPlan, isMissingStripeObject } from "@/lib/stripe-mode";
import { fmtRON, roTrackUrl } from "@/lib/ro/config";
import { refreshStockPages } from "@/lib/stock-pages";
import { heldLines, reserveStock, restockStock, noteStock, type StockCtx } from "@/lib/stock-ledger";
import { CONFIRM_REQUEST_AUTO, NOT_CLAIMED, sendConfirmRequest } from "@/lib/confirm-request";
import { allProducts } from "@/lib/products";
import { getPriceOverrides, applyOverrides } from "@/lib/price-overrides";
import { calcBundleDiscount } from "@/lib/bundles";
import { BG_SHIPPING_EUR } from "@/lib/shipping-rules";
import { orderInScope, parcelGroupOf, productAllowed, staffGroupOf, type StaffGroup } from "@/lib/staff-scope";
import { isMainSite } from "@/lib/source-site";
import { createEcontLabel, cancelEcontLabel, labelMode, promoteAcceptedLabels } from "@/lib/econt-shipping";
import { lockCheck, CHANGED_JUST_NOW } from "@/lib/order-conflict";
import { buildCustomerEmail, customerSubjects, sendCustomerEmail } from "@/lib/order-notify";
import { langOf, mayEmail } from "@/lib/mail-policy";
import { fakeReasonText, fakeLogStatus } from "@/lib/fake-reason";
import { stopAutoConfirm } from "@/lib/auto-confirm";
import { noAnswerOnce, NO_ANSWER_TODAY_TEXT } from "@/lib/no-answer";
import { whoName } from "@/lib/admin-names";
import { snapshot, refundedBlock, cancelledBlock, roUnpaidBlock, notifyRo, confirmOrderCore, type Snap } from "@/lib/order-confirm";

const ORDERS_PATH = "/lr-panel-v8m3q/orders";

// Коко / Деивид (fulfillment, owner 02.12.2026) work on this board, each on HIS group only (lib/staff-scope.ts): an order outside
// his group is "not found" for every action, checked here on the server (a server action can be called from any page, with any id).
// Коко owns the whole MIXED order (call, confirm, cancel); Деивид only the orders that are all new-collection jewellery.
async function staffGroup(): Promise<StaffGroup | null> {
  const s = await getAdminSession();
  return s?.role === "fulfillment" ? staffGroupOf(s.shipGroup) : null;
}
async function fulfillmentBlock(ids: number[]): Promise<string | null> {
  const g = await staffGroup();
  if (!g) return null;
  const want = [...new Set(ids)];
  if (!want.length) return null;
  const { data, error } = await (await adminDb()).from("orders").select("id, items, source_site").in("id", want);
  if (error) return "Поръчката не е намерена.";
  const rows = (data ?? []) as { items: OrderItem[] | null; source_site: string | null }[];
  return rows.length === want.length && rows.every((r) => orderInScope(g, r as never)) ? null : "Поръчката не е намерена.";
}

// token: the row's updated_at from lockCheck - the write only lands while nobody changed the order since (optimistic lock).
// A refused order stays refused (owner, 04.12.2026): a status write never lands on a "cancelled" row (.neq below), whatever screen
// it comes from (a stale card, a second tab, an old build). Only an explicit "return the refused order" action may do that.
async function patchOrder(id: number, patch: Record<string, unknown>, token?: string | null): Promise<string | null> {
  const supabase = await adminDb();
  const movesStatus = typeof patch.status === "string" && patch.status !== "cancelled";
  let q = supabase.from("orders").update(patch).eq("id", id);
  if (token) q = q.eq("updated_at", token);
  if (movesStatus) q = q.neq("status", "cancelled");
  const { data, error } = await q.select("id");
  if (error) {
    console.error("[orders] update error:", error.message);
    return error.message;
  }
  if (movesStatus && !data?.length) {
    const { data: now } = await supabase.from("orders").select("status, order_ref").eq("id", id).maybeSingle();
    if ((now as { status?: string } | null)?.status === "cancelled") return cancelledBlock([now as Snap]);
  }
  if (token && !data?.length) return CHANGED_JUST_NOW;
  revalidatePath(ORDERS_PATH);
  return null;
}

// ── Optimistic lock (lib/order-conflict.ts): `expected` = the updated_at the board showed. ──
async function guard(id: number, expected?: string | null): Promise<{ token: string | null; conflict: string | null }> {
  if (!expected) return { token: null, conflict: null };
  const me = await getAdminSession();
  return lockCheck(await adminDb(), id, expected, me?.email ?? null);
}

// ── Econt labels (lib/econt-shipping.ts) ──
// Confirmed -> the label is made right after the answer goes back (the board's polling shows it a few seconds later).
function autoLabels(supabase: SupabaseClient, ids: number[]): void {
  if (labelMode() === "off" || !ids.length) return;
  after(async () => {
    for (const id of ids) {
      const r = await createEcontLabel(supabase, id).catch((e) => ({ ok: false as const, error: String(e) }));
      if (!r.ok) console.warn("[orders] auto label", id, r.error);
    }
  });
}
// Cancelled -> its label is deleted in Econt (only while Econt has not taken the parcel). Returns a line for the card, or null.
async function cancelLabels(supabase: SupabaseClient, ids: number[]): Promise<string | null> {
  const msgs: string[] = [];
  for (const id of ids) {
    const r = await cancelEcontLabel(supabase, id).catch((e) => ({ ok: false, message: String(e), state: "error" as const }));
    if (r.message) msgs.push(r.message);
  }
  return msgs.length ? msgs.join(" ") : null;
}
// Cancelled -> Деивид is told (e-mail + his bell) when HIS parcel was in it (lib/partner/cancel-notify.ts). Runs after the answer
// (and after the Econt labels were annulled, so the e-mail says whether his waybill is still alive); never blocks or fails the cancel.
async function tellPartner(ids: number[]): Promise<void> {
  if (!ids.length) return;
  const by = (await getAdminSession().catch(() => null))?.email ?? null;
  after(() => notifyCancelledMany(ids, by));
}
const joinMsgs = (...m: (string | null | undefined)[]): string | null => m.filter(Boolean).join(" ") || null;

// Unified model: EVERY item is decremented from wallet_inventory at order time,
// so a cancel/return must put the units back — else the counter only drifts down.
// Called only when the order was actually holding stock (HOLDS_STOCK guard →
// prevents a double-restock on re-cancel). restock_wallet_stock skips any slug
// not present in wallet_inventory.
// Owner 12.12.2026: only what the lines really took goes back (a hand-made line saved at 0 has stock_reserved false), and every
// change is written to inventory_movements with the reason, the order and who pressed it (lib/stock-ledger.ts).
async function restockOrderItems(
  supabase: SupabaseClient,
  items: OrderItem[] | null | undefined,
  ctx: Omit<StockCtx, "actor">,
): Promise<string | null> {
  const restock = heldLines(items);
  if (!restock.length) return null;
  const error = await restockStock(supabase, restock, { ...ctx, actor: await actorEmail() });
  if (error) { console.error("[orders] restock_wallet_stock error:", error); return error; }
  await refreshStockPages(restock, "restocked");
  return null;
}
async function actorEmail(): Promise<string> {
  return (await getAdminSession().catch(() => null))?.email ?? "панел";
}
async function orderRefOf(sb: SupabaseClient, orderId: number): Promise<string | null> {
  const { data } = await sb.from("orders").select("order_ref").eq("id", orderId).maybeSingle();
  return (data as { order_ref?: string | null } | null)?.order_ref ?? null;
}

const HOLDS_STOCK = (status: string) => (RESERVING_STATUSES as readonly string[]).includes(status);

/** The order was cancelled: its parcels that had not left are cancelled too (the labels go through cancelLabels). */
async function cancelParcelsOf(supabase: SupabaseClient, ids: number[]): Promise<void> {
  if (!ids.length) return;
  const { error } = await supabase.from("order_shipments").update({ status: "cancelled" }).in("order_id", ids).eq("status", "pending");
  if (error && !/order_shipments/.test(error.message)) console.error("[orders] parcels cancel:", error.message);
}

// ── Romanian orders share this board with the Bulgarian ones. Every action that changes a Romanian order also sends the customer a
// Romanian e-mail (lib/ro/panel-mail.ts), but only when the order really moves into that state (a repeated click mails nobody) and
// never for a Bulgarian order. A mail problem never undoes the status change: it is returned as a warning text for the card. ─────
// Потвърждава / big ПОТВЪРДИ button → confirmed (stock stays reserved).
export async function confirmOrder(id: number, expected?: string | null): Promise<string | null> {
  { const denied = await fulfillmentBlock([id]); if (denied) return denied; }
  const supabase = await adminDb();
  const lock = await guard(id, expected);
  if (lock.conflict) return lock.conflict;
  // The SAME function the automatic confirmation uses (lib/order-confirm.ts, lib/auto-confirm.ts): blocks, the conditional write,
  // the Econt label with every rule (lib/econt-shipping.ts), the Romanian e-mail.
  const r = await confirmOrderCore(supabase, id, { token: lock.token, labels: "after" });
  if (r.wrote) revalidatePath(ORDERS_PATH);
  return r.error ?? r.warning;
}

// Отказва → cancelled, with a structured reason so an ACTIVE refusal (lost sale)
// is distinguishable from UNREACHABLE contact (logistics) in the stats.
// category: refused | unreachable | wrong_number | other. Only a genuine phone
// refusal counts as call_state='refused' (the customer-history badge).
export async function cancelOrder(id: number, category: string, reason: string, expected?: string | null): Promise<string | null> {
  { const denied = await fulfillmentBlock([id]); if (denied) return denied; }
  const lock = await guard(id, expected);
  if (lock.conflict) return lock.conflict;
  // Only a genuine phone refusal touches call_state (it feeds the customer-
  // history "отказал" badge). Other reasons keep their detail in cancel_category
  // and leave call_state alone — the enum call_state_t only allows
  // pending/confirmed/no_answer/refused, so writing the raw category throws.
  const patch: Record<string, unknown> = { status: "cancelled", cancel_category: category, cancel_reason: reason || null };
  if (category === "refused") patch.call_state = "refused";
  const supabase = await adminDb();
  const [b] = await snapshot(supabase, [id]);
  if (b && isPaidCard(b)) return cancelPaidCardOrder(supabase, b, patch, category);
  let q = supabase.from("orders").update(patch).eq("id", id);
  if (lock.token) q = q.eq("updated_at", lock.token);
  const { data: hit, error } = await q.select("id");
  if (error) { console.error("[orders] cancel error:", error.message); return error.message; }
  if (lock.token && !hit?.length) return CHANGED_JUST_NOW;
  let stockError: string | null = null;
  if (b && HOLDS_STOCK(b.status)) await restockOrderOnce(supabase, id, b.items, async (it) => { stockError = (await restockOrderItems(supabase, it as OrderItem[], { reason: "cancel", ref: b.order_ref, note: category })) ?? stockError; });
  const stockMsg = stockError ? "Внимание: наличността НЕ се върна автоматично. Кажи на Давид да я оправи в Инвентар." : null;
  await cancelParcelsOf(supabase, [id]);
  revalidatePath(ORDERS_PATH);
  const labelMsg = await cancelLabels(supabase, [id]);
  await tellPartner([id]);
  // Romanian customer: cancellation e-mail (wording by category).
  return joinMsgs(stockMsg, labelMsg, await notifyRo(supabase, b ? [b] : [], (st) => st === "cancelled", { kind: "order_cancelled", category }));
}

// A PAID card order is cancelled together with its refund. Order of events matters:
//   1. refund in Stripe FIRST (idempotent per order + payment): if Stripe refuses, nothing else changes and staff are told;
//   2. mark payment_status = refunded (so the charge.refunded webhook finds nothing left to do);
//   3. cancel with ONE conditional UPDATE (only while new/confirmed) and put the stock back only if THIS call did the cancelling,
//      so a webhook that got there first can never cause a second restock.
// A Romanian customer then gets the Romanian cancellation e-mail that says the card payment is being refunded.
async function cancelPaidCardOrder(
  supabase: SupabaseClient, b: Snap, patchIn: Record<string, unknown>, category: string,
): Promise<string | null> {
  let patch = patchIn;
  // A TEST payment (Stripe test mode: session id cs_test_..., or no Stripe key on this site, or a live key that cannot see a test payment)
  // has no money to give back: it is cancelled without asking Stripe and WITHOUT an e-mail to the customer. A LIVE payment that cannot be
  // refunded from here is never cancelled silently (lib/stripe-mode.ts).
  let testPayment = false;
  if (b.payment_status !== "refunded") {
    const plan = refundPlan(b.stripe_session_id, process.env.STRIPE_SECRET_KEY);
    if (plan.action === "refuse") return plan.message;
    if (plan.action === "skip") testPayment = true;
    else {
      const pi = String(b.stripe_payment_intent ?? "");
      if (!pi) return "Платена с карта, но липсва номер на плащането в Stripe: върни сумата ръчно от Stripe и после откажи поръчката.";
      try {
        await getStripe().refunds.create({ payment_intent: pi }, { idempotencyKey: `panel-refund-${b.order_ref ?? b.id}-${pi}` });
      } catch (e) {
        if (isMissingStripeObject(e)) testPayment = true;   // Stripe has no such payment for this key: it was a test payment
        else {
          console.error("[orders] Stripe refund failed:", e instanceof Error ? e.message : e);
          return `Връщането на парите през Stripe не успя (${e instanceof Error ? e.message : "грешка"}): поръчката НЕ е отказана. Опитай пак или върни сумата от Stripe.`;
        }
      }
      if (!testPayment) {
        const marked = await supabase.from("orders").update({ payment_status: "refunded" }).eq("id", b.id).neq("payment_status", "refunded");
        if (marked.error) console.error("[orders] refund mark failed (the refund itself went through):", marked.error.message);
      }
    }
  }
  if (testPayment) patch = { ...patch, cancel_reason: [patch.cancel_reason, "тестово плащане: без връщане на пари, без имейл"].filter(Boolean).join(" · ") };
  const done = await supabase.from("orders").update(patch).eq("id", b.id).in("status", ["new", "confirmed"]).select("id, items");
  if (done.error) { console.error("[orders] cancel after refund failed:", done.error.message); return `Сумата е върната, но отказът не се записа (${done.error.message}). Натисни Откажи отново.`; }
  if (done.data?.length) { await restockOrderOnce(supabase, b.id, (done.data[0] as { items: OrderItem[] }).items, (it) => restockOrderItems(supabase, it as OrderItem[], { reason: "cancel", ref: b.order_ref, note: `${category}, платена с карта` })); await cancelParcelsOf(supabase, [b.id]); }
  revalidatePath(ORDERS_PATH);
  const labelMsg = await cancelLabels(supabase, [b.id]);
  if (done.data?.length) await tellPartner([b.id]);
  if (testPayment) return labelMsg;   // a test order: the customer (a Romanian test address too) gets no e-mail
  return joinMsgs(labelMsg, await notifyRo(supabase, [b], (st) => st === "cancelled", { kind: "order_cancelled", category, refundLabel: fmtRON(Number(b.total ?? 0)) }));
}

// "Потвърдете поръчката си" e-mail (lib/confirm-request.ts). Owner 08.12.2026: called ONLY after the FIRST "Не вдига" (attempt 1),
// no longer at every press (07.12.2026). Once per order, only while the
// automatic mode is on. sendConfirmRequest re-checks everything (attempt 1/2, still new, has e-mail, not mailed yet) and never throws;
// a mail problem never blocks the "не вдига" press.
async function autoConfirmRequest(supabase: SupabaseClient, id: number): Promise<void> {
  if (!CONFIRM_REQUEST_AUTO) return;
  const r = await sendConfirmRequest(supabase, id);
  if (!r.ok && r.reason !== "dry-run" && r.reason !== NOT_CLAIMED && r.reason !== "вече изпратен" && r.reason !== "няма имейл" && r.reason !== "не е „не вдига (1/2/3)“") console.warn("[orders] confirm e-mail not sent", id, r.reason);
}

// „Не вдига" → never locks. Atomic server-side increment (no race on rapid
// presses); the audit trigger logs each attempt with the exact time + who.
// "Спри авто" (owner 07.12.2026): the order stops waiting for the automatic confirmation and goes into the call list at once
// (Коко / Деивид too, on their own orders - fulfillmentBlock). History row with the admin's name.
export async function stopAutoConfirmAction(id: number): Promise<string | null> {
  { const denied = await fulfillmentBlock([id]); if (denied) return denied; }
  const me = await getAdminSession();
  if (!me) return "Нямате достъп (влезте отново в панела).";
  const supabase = await adminDb();
  const err = await stopAutoConfirm(supabase, id, whoName(me.email ?? null));
  if (err) return err;
  const { count } = await supabase.from("order_status_log").select("order_id", { count: "exact", head: true }).eq("order_id", id);
  await supabase.from("order_status_log").insert({
    order_id: id, old_status: "авто-потвърждение", new_status: "спряно ръчно - за обаждане",
    changed_by: me.userId ?? null, changed_by_email: me.email ?? null, change_number: (count ?? 0) + 1,
  });
  revalidatePath(ORDERS_PATH);
  return null;
}

export async function markNoAnswer(id: number, expected?: string | null, shownAttempts?: number | null): Promise<string | null> {
  { const denied = await fulfillmentBlock([id]); if (denied) return denied; }
  { const lock = await guard(id, expected); if (lock.conflict) return lock.conflict; }
  try {
    const supabase = await adminDb();
    const r = await noAnswerOnce(supabase, id, shownAttempts);
    if (r.error) {
      console.error("[orders] no-answer error:", r.error);
      return r.error;
    }
    if (!r.counted) { revalidatePath(ORDERS_PATH); return r.reason === "today" ? NO_ANSWER_TODAY_TEXT : null; }   // the same press twice / already today: nothing more
    if (r.attempts === 1) await autoConfirmRequest(supabase, id);   // owner 08.12.2026: the e-mail ONCE, after the FIRST "Не вдига"
    revalidatePath(ORDERS_PATH);
    return null;
  } catch (e) {
    console.error("[orders] no-answer exception:", e);
    return e instanceof Error ? e.message : "Грешка при 'не вдига'";
  }
}

// ── Bulk actions on a visually-grouped set of orders (same customer, identical
// address). Each row is updated individually so the audit trigger fires (and
// logs) once per order — a group action leaves one audit entry per order. ──────
export async function confirmOrders(ids: number[]): Promise<string | null> {
  { const denied = await fulfillmentBlock(ids); if (denied) return denied; }
  if (!ids.length) return null;
  const supabase = await adminDb();
  const before = await snapshot(supabase, ids);
  const blocked = cancelledBlock(before) ?? refundedBlock(before) ?? roUnpaidBlock(before);
  if (blocked) return blocked;
  const { error } = await supabase.from("orders")
    .update({ status: "confirmed", call_state: "confirmed" })
    .in("id", ids).neq("status", "cancelled");
  if (error) { console.error("[orders] bulk confirm error:", error.message); return error.message; }
  revalidatePath(ORDERS_PATH);
  autoLabels(supabase, ids);
  return notifyRo(supabase, before, (st) => st === "confirmed", { kind: "order_confirmed" });
}

export async function cancelOrders(ids: number[], category: string, reason: string): Promise<string | null> {
  { const denied = await fulfillmentBlock(ids); if (denied) return denied; }
  if (!ids.length) return null;
  const patch: Record<string, unknown> = { status: "cancelled", cancel_category: category, cancel_reason: reason || null };
  if (category === "refused") patch.call_state = "refused";
  const supabase = await adminDb();
  const before = await snapshot(supabase, ids);
  if (before.some(isPaidCard)) return "В групата има поръчка, платена с карта: откажи я отделно (връща се и сумата през Stripe).";
  const { error } = await supabase.from("orders").update(patch).in("id", ids);
  if (error) { console.error("[orders] bulk cancel error:", error.message); return error.message; }
  for (const o of before) {
    if (HOLDS_STOCK(o.status)) await restockOrderOnce(supabase, o.id, o.items, (it) => restockOrderItems(supabase, it as OrderItem[], { reason: "cancel", ref: o.order_ref, note: category }));
  }
  await cancelParcelsOf(supabase, ids);
  revalidatePath(ORDERS_PATH);
  const labelMsg = await cancelLabels(supabase, ids);
  await tellPartner(ids);
  return joinMsgs(labelMsg, await notifyRo(supabase, before, (st) => st === "cancelled", { kind: "order_cancelled", category }));
}

// ── Повторни поръчки (lib/duplicate-orders.ts) ─────────────────────────────────────────────────────────────────────────────────
// "Отмени като дубликат": cancelled, cancel_category/cancel_reason "duplicate", the stock goes back, and NO e-mail to the customer
// (the customer meant one order; a cancellation mail would only confuse - not even a Romanian one, so notifyRo is deliberately not called).
// call_state is left alone, so the customer's "отказал" history is not touched. Only an order still holding stock and not yet shipped.
export async function cancelAsDuplicate(id: number, reason = "duplicate"): Promise<string | null> {
  { const denied = await fulfillmentBlock([id]); if (denied) return denied; }
  const supabase = await adminDb();
  const [b] = await snapshot(supabase, [id]);
  if (!b) return "Поръчката не е намерена.";
  if (b.status === "cancelled") return null;
  if (isPaidCard(b)) return "Платена с карта: откажи я от „Откажи“ (връща се и сумата през Stripe), не като дубликат.";
  if (b.status !== "new" && b.status !== "confirmed") return "Поръчката вече е изпратена или приключена: не може да се откаже като дубликат.";
  // ONE conditional UPDATE: only while it is still new/confirmed, and the stock is put back only if THIS call did the cancelling.
  const done = await supabase.from("orders")
    .update({ status: "cancelled", cancel_category: "duplicate", cancel_reason: reason })
    .eq("id", id).in("status", ["new", "confirmed"]).select("id, items");
  if (done.error) { console.error("[orders] cancel-as-duplicate error:", done.error.message); return done.error.message; }
  if (done.data?.length) { await restockOrderOnce(supabase, id, (done.data[0] as { items: OrderItem[] }).items, (it) => restockOrderItems(supabase, it as OrderItem[], { reason: "cancel", ref: b.order_ref, note: "дубликат" })); await cancelParcelsOf(supabase, [id]); }
  revalidatePath(ORDERS_PATH);
  const labelMsg = await cancelLabels(supabase, [id]);
  if (done.data?.length) await tellPartner([id]);
  return labelMsg;
}

// "Не е дубликат": the owner says these orders are legitimate. They stop counting for duplicate detection (also for any later order).
export async function dismissDuplicateGroup(ids: number[]): Promise<string | null> {
  { const denied = await fulfillmentBlock(ids); if (denied) return denied; }
  if (!ids.length) return null;
  const supabase = await adminDb();
  const { error } = await supabase.from("orders").update({ duplicate_dismissed_at: new Date().toISOString() }).in("id", ids);
  if (error) {
    console.error("[orders] dismiss-duplicate error:", error.message);
    return /duplicate_dismissed_at|schema cache|column/i.test(error.message)
      ? "Липсва колоната в базата: пусни supabase/orders_duplicates.sql в Supabase и опитай пак."
      : error.message;
  }
  revalidatePath(ORDERS_PATH);
  return null;
}

export async function markNoAnswerOrders(ids: number[]): Promise<string | null> {
  { const denied = await fulfillmentBlock(ids); if (denied) return denied; }
  if (!ids.length) return null;
  try {
    const supabase = await adminDb();
    let counted = 0, today = 0;
    for (const id of ids) {
      const r = await noAnswerOnce(supabase, id, null);
      if (r.error) { console.error("[orders] bulk no-answer error:", r.error); return r.error; }
      if (r.counted) counted++;
      if (r.reason === "today") today++;
      if (r.counted && r.attempts === 1) await autoConfirmRequest(supabase, id);   // e-mail only after the first "Не вдига" (owner 08.12.2026)
    }
    revalidatePath(ORDERS_PATH);
    return !counted && today ? NO_ANSWER_TODAY_TEXT : null;
  } catch (e) {
    return e instanceof Error ? e.message : "Грешка при 'не вдига'";
  }
}

// HARD GUARD (24.10.2026): money already taken by Stripe must never be collected a second time by Econt.
//   - a card order with no paid card payment (inconsistent) is never shipped from here;
//   - an order with a paid card payment is shipped only on a waybill whose cash-on-delivery amount Econt reports as 0;
//     a waybill Econt cannot find (or Econt unreachable) blocks too - "not verified" is not "0".
async function codGuard(snap: Snap | undefined, awb: string): Promise<string | null> {
  if (!snap) return null;
  const ref = snap.order_ref ?? `#${snap.id}`;
  if (cardMoneyMissing(snap)) return `СТОП: поръчка ${ref} е с плащане с карта, но плащане няма. Не изпращай - провери в Stripe.`;
  if (!hasCardMoney(snap)) return null;
  const cod = await econtCodAmount(awb, snap.created_at ? new Date(snap.created_at).getTime() : Date.now() - 14 * 86_400_000, (snap as { source_site?: string | null }).source_site);
  if (cod === null) return `СТОП: поръчка ${ref} е ПЛАТЕНА С КАРТА, а не намирам товарителница ${awb} в Еконт и не мога да проверя, че наложеният платеж е 0. Провери номера и опитай пак след минута.`;
  if (cod > 0.01) return `СТОП: товарителница ${awb} е с наложен платеж ${cod.toFixed(2)}, а поръчка ${ref} е ПЛАТЕНА С КАРТА. Анулирай товарителницата в Еконт и направи нова с наложен платеж 0.`;
  return null;
}

// Ship → tracking required. The DB trigger also blocks 'shipped' without it.
export async function shipOrder(id: number, tracking: string, expected?: string | null): Promise<string | null> {
  { const denied = await fulfillmentBlock([id]); if (denied) return denied; }
  const lock = await guard(id, expected);
  if (lock.conflict) return lock.conflict;
  const t = (tracking ?? "").trim();
  const [snap] = await snapshot(await adminDb(), [id]);
  if (snap && isRoOrder(snap)) return shipRoOrder(id, t, ""); // a Romanian order has an AWB of its own courier, never an Econt waybill
  if (!t) return "Въведи тракинг номер от Еконт първо";
  const blocked = cancelledBlock(snap ? [snap] : []) ?? refundedBlock(snap ? [snap] : []);
  if (blocked) return blocked;
  const codBlocked = await codGuard(snap, t);
  if (codBlocked) return codBlocked;
  // a MIXED order has two parcels with two waybills: one number for the whole order would be wrong for one of them
  const { data: parts } = await (await adminDb()).from("order_shipments").select("id").eq("order_id", id);
  if ((parts ?? []).length > 1) return "Смесена поръчка (2 пратки): въведи номера на всяка пратка поотделно, в кутията „Пратки“.";
  const err = await patchOrder(id, { tracking_number: t, status: "shipped" }, lock.token);
  if (!err) await markOnlyParcelShipped(await adminDb(), id, t);
  return err;
}

// ── One PARCEL of a mixed order (owner, 01.12.2026): shipped / delivered / returned / cancelled each on its own. ──
// The order follows (syncOrderFromShipments): 'shipped' once every live parcel left. A parcel cancelled or returned alone puts back
// ONLY its own lines, once (restockParcelOnce).

async function parcelForAdmin(shipmentId: number) {
  const g = await staffGroup();
  const sb = await adminDb();
  const s = await readShipment(sb, shipmentId);
  if (!s) return { err: "Пратката не е намерена." } as const;
  // Коко / Деивид: only HIS parcel (Коко never touches Деивид's parcel of a mixed order, and the other way round)
  if (g && s.ship_group !== parcelGroupOf(g)) return { err: "Пратката не е намерена." } as const;
  return { sb, s } as const;
}

export async function shipParcel(shipmentId: number, tracking: string): Promise<string | null> {
  const p = await parcelForAdmin(shipmentId);
  if ("err" in p) return p.err ?? null;
  const t = String(tracking ?? "").replace(/\s+/g, "");
  if (!t) return "Въведи тракинг номер от Еконт първо";
  const { data: o } = await p.sb.from("orders").select("status").eq("id", p.s.order_id).maybeSingle();
  if ((o as { status?: string } | null)?.status !== "confirmed") return "Поръчката не е потвърдена (или е отказана): пратката не се изпраща.";
  const { data, error } = await p.sb.from("order_shipments").update({ status: "shipped", tracking_number: t, shipped_at: new Date().toISOString() }).eq("id", shipmentId).eq("status", "pending").select("id");
  if (error) return error.message;
  if (!data?.length) return "Пратката вече е изпратена или отказана.";
  await syncOrderFromShipments(p.sb, p.s.order_id);
  revalidatePath(ORDERS_PATH);
  return null;
}

export async function cancelParcel(shipmentId: number): Promise<string | null> {
  const p = await parcelForAdmin(shipmentId);
  if ("err" in p) return p.err ?? null;
  const { data: all } = await p.sb.from("order_shipments").select("id, status").eq("order_id", p.s.order_id);
  const live = ((all ?? []) as { id: number; status: string }[]).filter((x) => x.status !== "cancelled" && x.id !== shipmentId);
  if (!live.length) return "Това е единствената пратка: откажи цялата поръчка с „Откажи“.";
  if (p.s.status !== "pending") return "Пратката вече е изпратена: ако се върне, маркирай я „Върната“.";
  const { data } = await p.sb.from("order_shipments").update({ status: "cancelled" }).eq("id", shipmentId).eq("status", "pending").select("id");
  if (!data?.length) return "Пратката е променена междувременно. Презареди.";
  const { cancelShipmentLabel } = await import("@/lib/econt-shipping");
  const lab = await cancelShipmentLabel(p.sb, shipmentId);
  const pref = await orderRefOf(p.sb, p.s.order_id);
  await restockParcelOnce(p.sb, shipmentId, (it) => restockOrderItems(p.sb, it as OrderItem[], { reason: "cancel", ref: pref, note: "отказана пратка" }));
  await syncOrderFromShipments(p.sb, p.s.order_id);
  revalidatePath(ORDERS_PATH);
  if (p.s.ship_group === "partner") {   // HIS parcel alone was cancelled (Коко's part still goes): tell him; Коко's parcel: nothing to him
    const by = (await getAdminSession().catch(() => null))?.email ?? null;
    after(() => notifyOrderCancelled(p.s.order_id, by).then(() => undefined));
  }
  return lab.ok ? null : lab.message;
}

export async function markParcelReturned(shipmentId: number): Promise<string | null> {
  const p = await parcelForAdmin(shipmentId);
  if ("err" in p) return p.err ?? null;
  const { data } = await p.sb.from("order_shipments").update({ status: "returning" }).eq("id", shipmentId).in("status", ["shipped", "delivered"]).select("id");
  if (!data?.length) return "Пратката не е изпратена: не може да е върната.";
  revalidatePath(ORDERS_PATH);
  return null;
}

/** "На рафта" / "Брак" for ONE returned parcel of a mixed order (owner 12.12.2026): only HIS parcel (Деивид the women's jewellery,
 *  Коко his own). "На рафта" puts its lines back in stock, "Брак" does not; both are written to the stock history. Once. */
export async function decideParcelReturn(shipmentId: number, decision: "shelf" | "scrap"): Promise<string | null> {
  const p = await parcelForAdmin(shipmentId);
  if ("err" in p) return p.err ?? null;
  const res = await decideParcelReturnTx(p.sb, shipmentId, decision === "scrap" ? "scrap" : "shelf", await actorEmail());
  revalidatePath(ORDERS_PATH);
  return res === "done" ? null : "Тази пратка вече е проверена (или не е върната).";
}

// Ship a Romanian order: AWB of the Romanian courier (typed in by hand) + optional tracking link, then the customer's Romanian
// "colet expediat" e-mail (once: ship_email_sent_at). The Bulgarian shipped e-mail is driven by Econt tracking and never fires
// for a Romanian order (is_international = true, see lib/market.ts).
export async function shipRoOrder(id: number, awb: string, trackUrl: string): Promise<string | null> {
  { const denied = await fulfillmentBlock([id]); if (denied) return denied; }
  const tracking = (awb ?? "").trim();
  if (!tracking) return "Въведи AWB номер на куриера първо";
  const typed = (trackUrl ?? "").trim();
  if (typed && !/^https:\/\//i.test(typed)) return "Линкът за проследяване трябва да започва с https://";
  const url = typed || roTrackUrl(tracking);                                   // empty field: Speedy's tracking page for this AWB

  const supabase = await adminDb();
  const { data: order, error: readErr } = await supabase.from("orders").select("*").eq("id", id).single();
  if (readErr || !order) return readErr?.message ?? "Поръчката не е намерена";
  if (!isRoOrder(order)) return "Това не е румънска поръчка.";
  const blocked = cancelledBlock([order as Snap]) ?? refundedBlock([order as Snap]) ?? roUnpaidBlock([order as Snap]);
  if (blocked) return blocked;

  const now = new Date().toISOString();
  const { error } = await supabase.from("orders").update({ tracking_number: tracking, status: "shipped", shipped_at: now }).eq("id", id).neq("status", "cancelled");
  if (error) { console.error("[orders] ship RO error:", error.message); return error.message; }
  revalidatePath(ORDERS_PATH);

  // Claim first (only while ship_email_sent_at is still empty), then send: two clicks can never both mail the customer.
  const { data: claimed, error: claimErr } = await supabase.from("orders").update({ ship_email_sent_at: now })
    .eq("id", id).is("ship_email_sent_at", null).select("id");
  if (claimErr) return `Статусът е променен, но имейлът не е изпратен (${claimErr.message}).`;
  if (!claimed?.length) return null;                                           // the customer already has the shipped e-mail
  const warning = await sendRoPanelMail(supabase, id, { kind: "shipment_shipped", awb: tracking, trackUrl: url });
  if (warning) {
    const { error: relErr } = await supabase.from("orders").update({ ship_email_sent_at: null }).eq("id", id).eq("ship_email_sent_at", now);
    if (relErr) console.error("[orders] RO ship: could not release the e-mail claim", id, relErr.message);
  }
  return warning;
}

// Append a timestamped comment to the order's note history. Append-only —
// stored as newline-separated lines inside call_notes (no schema change) so a
// note a caller wrote is NEVER overwritten/lost. Time stamped in Europe/Sofia.
export async function addOrderNote(id: number, text: string): Promise<string | null> {
  { const denied = await fulfillmentBlock([id]); if (denied) return denied; }
  const t = (text ?? "").trim();
  if (!t) return null;
  const supabase = await adminDb();
  const { data, error: readErr } = await supabase
    .from("orders").select("call_notes").eq("id", id).single();
  if (readErr) {
    console.error("[orders] note read error:", readErr.message);
    return readErr.message;
  }
  const stamp = new Date().toLocaleString("bg-BG", {
    day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Sofia",
  });
  const line = `[${stamp}] ${t}`;
  const prev = (data?.call_notes ?? "").trim();
  return patchOrder(id, { call_notes: prev ? `${prev}\n${line}` : line });
}

// Shipped → completed. Manual fallback until the Econt auto-close is built.
// Tagged 'manual' so completions closed by hand stay distinguishable from the
// ones Econt confirmed (those set completed_source='econt').
export async function markCompleted(id: number, expected?: string | null): Promise<string | null> {
  { const denied = await fulfillmentBlock([id]); if (denied) return denied; }
  const lock = await guard(id, expected);
  if (lock.conflict) return lock.conflict;
  const supabase = await adminDb();
  const before = await snapshot(supabase, [id]);
  const err = await patchOrder(id, {
    status: "completed",
    completed_at: new Date().toISOString(),
    completed_source: "manual",
  }, lock.token);
  if (err) return err;
  await mirrorOnlyParcel(supabase, id, { status: "delivered", delivered_at: new Date().toISOString() });
  return notifyRo(supabase, before, (st) => st === "completed", { kind: "order_delivered" });
}

// Shipment came back / customer never took it → status 'returning'. Leather is
// NOT restocked here — that happens only on the confirmed 'restocked' transition
// (the cron's Econt receipt, or the "Взех пратката" button), never in transit.
// Sets returning_at so the cron may auto-restock it once Econt confirms receipt.
export async function markReturned(id: number, expected?: string | null): Promise<string | null> {
  { const denied = await fulfillmentBlock([id]); if (denied) return denied; }
  { const lock = await guard(id, expected); if (lock.conflict) return lock.conflict; }
  const supabase = await adminDb();
  const before = await snapshot(supabase, [id]);
  const nowIso = new Date().toISOString();
  let { error } = await supabase.from("orders").update({ status: "returning", returning_at: nowIso }).eq("id", id).neq("status", "cancelled");
  if (error && /returning|returning_at|column|schema cache|enum|invalid input/i.test(error.message)) {
    ({ error } = await supabase.from("orders").update({ status: "returned" }).eq("id", id).neq("status", "cancelled")); // pre-migration
  }
  if (error) { console.error("[orders] return error:", error.message); return error.message; }
  await mirrorOnlyParcel(supabase, id, { status: "returning" });
  revalidatePath(ORDERS_PATH);
  const mailWarning = await notifyRo(supabase, before, isReturn, { kind: "order_returned" });
  // The panel never refunds a SHIPPED card order by itself: the money is returned by hand in Stripe. Say so right here.
  const paid = before.find((o) => hasCardMoney(o) && o.payment_status !== "refunded");
  // Only the Romanian customer gets a "returned parcel" e-mail (which promises the refund); a Bulgarian one is not mailed here.
  const refundNote = paid ? `Платена с карта: върни сумата в Stripe (Payments → плащането → Refund).${isRoOrder(paid) ? " Клиентът е уведомен, че ще получи парите обратно." : ""}` : null;
  return [refundNote, mailWarning].filter(Boolean).join(" ") || null;
}

// "Взех пратката" — Koko confirms the returning parcel is physically in hand →
// status 'restocked' + leather +1. Idempotent (blocked if already restocked, so
// a later cron pass can't double-count). Uses the admin's own session so the
// audit trigger records WHO pressed it (restocked_source also records 'button').
export async function decideReturn(id: number, decision: "shelf" | "scrap"): Promise<string | null> {
  { const denied = await fulfillmentBlock([id]); if (denied) return denied; }
  const supabase = await adminDb();
  const res = await decideReturnTx(supabase, id, decision === "scrap" ? "scrap" : "shelf", await actorEmail());
  if (res === "already") return "Тази пратка вече е проверена — наличността не се променя втори път.";
  revalidatePath(ORDERS_PATH);
  return null;
}

// Returned goods physically inspected and put back on the shelf. (Legacy flag —
// superseded by the 'restocked' status; kept so old data/routes don't break.)
export async function markReturnReviewed(id: number): Promise<string | null> {
  { const denied = await fulfillmentBlock([id]); if (denied) return denied; }
  return patchOrder(id, { return_reviewed: true });
}

// ── Рекламации (supabase/orders_complaints.sql) ──────────────────────────────
// A parcel that WAS delivered and comes back afterwards (defect / 14 days). The
// order's status is deliberately left alone - it was delivered, and Econt/Stripe
// say so - and the claim is written on top of it. The amount is what leaves the
// turnover (lib/revenue.ts subtracts it by complaint_at).

const COMPLAINT_MIGRATION_MISSING =
  "Рекламациите още не са включени в базата: пусни supabase/orders_complaints.sql в Supabase → SQL Editor.";

// True when the update failed only because the complaint columns do not exist yet.
const isMissingComplaintColumn = (msg: string): boolean =>
  /complaint/i.test(msg) && /column|schema cache|does not exist/i.test(msg);

/**
 * Open (or correct) a рекламация. `amount` is the money given back in the
 * order's own currency - left empty it becomes the goods part of the order
 * (total − доставка), which is exactly what the turnover had counted.
 */
export type ComplaintOutcome = "open" | "resolved" | "replaced" | "rejected";

export async function openComplaint(
  id: number,
  amount: number | null,
  reason: string,
  restock: boolean,
  outcome?: ComplaintOutcome,
): Promise<string | null> {
  { const denied = await fulfillmentBlock([id]); if (denied) return denied; }
  const supabase = await adminDb();
  const [before] = await snapshot(supabase, [id]);
  if (!before) return "Поръчката не е намерена.";

  const goods = Math.max(0, (Number(before.total) || 0) - (Number((before as { shipping_cost?: number | null }).shipping_cost) || 0));
  // A typed 0 is a real answer ("нищо не връщаме" - замяна, жест): keep it. Only an
  // empty field means "the goods part of the order".
  const amt = amount != null && Number.isFinite(amount) && amount >= 0 ? Math.round(Math.max(0, amount) * 100) / 100 : goods;
  const nowIso = new Date().toISOString();
  const already = (before as { complaint_at?: string | null }).complaint_at ?? null;
  const alreadyRestocked = (before as { complaint_restocked_at?: string | null }).complaint_restocked_at ?? null;

  const patch: Record<string, unknown> = {
    complaint_at: already ?? nowIso,        // keep the original date when only correcting
    complaint_amount: amt,
    complaint_reason: reason.trim() || null,
    complaint_state: outcome ?? (before as { complaint_state?: string | null }).complaint_state ?? "open",
  };
  if (outcome && outcome !== "open") patch.complaint_resolved_at = nowIso;
  if (outcome === "open") patch.complaint_resolved_at = null;
  // Stock goes back up only once, the first time we are told the goods are here.
  if (restock && !alreadyRestocked) patch.complaint_restocked_at = nowIso;

  const { error } = await supabase.from("orders").update(patch).eq("id", id);
  if (error) {
    console.error("[orders] complaint error:", error.message);
    return isMissingComplaintColumn(error.message) ? COMPLAINT_MIGRATION_MISSING : error.message;
  }
  // wallet_inventory +1 — only on the transition that just set complaint_restocked_at,
  // so a repeated press (or a later edit of the claim) can never double-count.
  if (patch.complaint_restocked_at) await restockOrderItems(supabase, before.items, { reason: "complaint", ref: before.order_ref });
  revalidatePath(ORDERS_PATH);

  // A card order is refunded by hand in Stripe, exactly like a returned parcel.
  const givingMoneyBack = (patch.complaint_state as string) !== "rejected" && (patch.complaint_state as string) !== "replaced" && (amt as number) > 0;
  const paid = givingMoneyBack && hasCardMoney(before) && before.payment_status !== "refunded";
  return paid ? "Платена с карта: върни сумата в Stripe (Payments → плащането → Refund)." : null;
}

/**
 * Close a рекламация: 'resolved' (money given back), 'replaced' (a new piece sent
 * instead - the money stays with us) or 'rejected' (not accepted - turnover keeps it).
 */
export async function setComplaintState(id: number, state: "open" | "resolved" | "replaced" | "rejected"): Promise<string | null> {
  { const denied = await fulfillmentBlock([id]); if (denied) return denied; }
  const supabase = await adminDb();
  const { error } = await supabase
    .from("orders")
    .update({ complaint_state: state, complaint_resolved_at: state === "open" ? null : new Date().toISOString() })
    .eq("id", id);
  if (error) {
    console.error("[orders] complaint state error:", error.message);
    return isMissingComplaintColumn(error.message) ? COMPLAINT_MIGRATION_MISSING : error.message;
  }
  revalidatePath(ORDERS_PATH);
  return null;
}

/**
 * Entered by mistake → wipe the claim. The turnover gets the money back on the
 * next load. Stock is NOT taken down again: if the goods were restocked they are
 * physically on the shelf, and correcting the count there is the inventory tab's job.
 */
export async function clearComplaint(id: number): Promise<string | null> {
  { const denied = await fulfillmentBlock([id]); if (denied) return denied; }
  const supabase = await adminDb();
  const [before] = await snapshot(supabase, [id]);
  const { error } = await supabase
    .from("orders")
    .update({ complaint_at: null, complaint_amount: null, complaint_reason: null, complaint_state: null, complaint_resolved_at: null })
    .eq("id", id);
  if (error) {
    console.error("[orders] complaint clear error:", error.message);
    return isMissingComplaintColumn(error.message) ? COMPLAINT_MIGRATION_MISSING : error.message;
  }
  revalidatePath(ORDERS_PATH);
  return (before as { complaint_restocked_at?: string | null } | undefined)?.complaint_restocked_at
    ? "Рекламацията е махната. Наличността НЕ е върната назад — стоката беше вкарана в склад, оправи броя от Инвентар, ако трябва."
    : null;
}

// Manual "check for new tracking numbers" — pulls getMyAWB and matches confirmed
// orders. Sure matches (unique phone + amount + date) are auto-filled; uncertain
// ones are returned for one-click confirmation. Uses the admin's own session.
export async function matchTracking(): Promise<{ ok: boolean; message: string; result?: MatchResult }> {
  const g = await staffGroup();
  const supabase = await adminDb();
  try {
    const promoted = await promoteAcceptedLabels(supabase).catch(() => 0);   // panel labels Econt has taken -> shipped
    // Коко / Деивид: only the orders of his group are matched (lib/econt.ts matchTrackingNumbers { group })
    const r = await matchTrackingNumbers(supabase, g ? { group: parcelGroupOf(g) } : {});
    // Instant Email 1 for parcels Econt has just physically accepted (sendTime
    // != null); dedup via ship_email_sent_at. Non-fatal — a mail/Econt/DB hiccup
    // (or the migration not yet run) must never fail the tracking match itself.
    let shipMsg = "";
    try {
      const s = await sendShipConfirmations(supabase);
      if (s.sent > 0) shipMsg = ` · изпратени ${s.sent} имейла „изпратена"`;
    } catch (e) {
      console.error("[orders] ship-confirm emails failed:", e);
    }
    revalidatePath(ORDERS_PATH);
    return {
      ok: true,
      message: `${promoted ? `Приети от Еконт ${promoted} · ` : ""}Сканирани ${r.scanned} · попълнени ${r.autoFilled.length} · за потвърждение ${r.pending.length} · без товарителница ${r.unmatched.length}${shipMsg}`,
      result: r,
    };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

// Confirm a suggested (uncertain) match → fill the tracking number + mark shipped.
export async function confirmMatch(orderId: number, awb: string): Promise<string | null> {
  { const denied = await fulfillmentBlock([orderId]); if (denied) return denied; }
  const supabase = await adminDb();
  const [snap] = await snapshot(supabase, [orderId]);
  const blocked = cancelledBlock(snap ? [snap] : []) ?? refundedBlock(snap ? [snap] : []) ?? roUnpaidBlock(snap ? [snap] : []) ?? (await codGuard(snap, awb));
  if (blocked) return blocked;
  const err = await patchOrder(orderId, { tracking_number: awb, status: "shipped" });
  if (err) return err;
  // Same instant Email 1 as the match button (sent only once Econt has accepted the parcel; once per order). Non-fatal.
  try {
    await sendShipConfirmations(supabase);
  } catch (e) {
    console.error("[orders] ship-confirm emails after confirmMatch failed:", e);
  }
  return null;
}

// Manual "check Econt now" — reconciles shipped orders against Econt using the
// admin's own session (works without the service-role key). Only completes
// orders Econt actually reports delivered, so it's still tamper-proof.
export async function checkEcontStatuses(): Promise<{ ok: boolean; message: string }> {
  // every shipped order of the shop (both groups): the owner's / the team's button; the hourly cron does the same for everyone
  if (await staffGroup()) return { ok: false, message: "Нямате достъп до това действие." };
  const supabase = await adminDb();
  try {
    const r = await reconcileShippedOrders(supabase);
    const backfilled = await classifyExistingReturns(supabase);
    revalidatePath(ORDERS_PATH);
    return { ok: true, message: `Проверени ${r.checked} · завършени ${r.completed} · върнати ${r.returned}${r.restocked ? ` · получени обратно ${r.restocked}` : ""}${backfilled ? ` · класифицирани ${backfilled}` : ""}` };
  } catch (e) {
    return { ok: false, message: String(e) };
  }
}

// "Маркирай като фалшива / тестова" (owner, 03.12.2026): ONLY the owner, and only with a reason (lib/fake-reason.ts). Excludes the order
// from stock and turnover. The trigger writes its plain "маркиране -> фалшива/тестова" row with the admin's e-mail; this adds the reason
// row right after it (same admin), and the history shows that one. Already fake = nothing written twice.
export async function setFake(id: number, reason: string, note?: string): Promise<string | null> {
  const me = await getAdminSession();
  if (me?.role !== "owner") return "Само собственикът може да маркира поръчка като фалшива.";
  const r = fakeReasonText(reason, note);
  if (!r.ok) return r.error;
  const supabase = await adminDb();
  const { data, error } = await supabase.from("orders").update({ excluded_from_stock: true }).eq("id", id).not("excluded_from_stock", "is", true).select("id");
  if (error) {
    console.error("[orders] setFake error:", error.message);
    return error.message;
  }
  if (!data?.length) { revalidatePath(ORDERS_PATH); return "Поръчката вече е маркирана като фалшива."; }
  const n = (await supabase.from("order_status_log").select("order_id", { count: "exact", head: true }).eq("order_id", id)).count ?? 0;
  const { error: logErr } = await supabase.from("order_status_log").insert({
    order_id: id, old_status: "маркиране", new_status: fakeLogStatus(r.text),
    changed_by: me.userId, changed_by_email: me.email, change_number: n + 1,
  });
  revalidatePath(ORDERS_PATH);
  if (logErr) {
    console.error("[orders] setFake reason log error:", logErr.message);
    return `Маркирана, но причината не се записа в историята: ${logErr.message}`;
  }
  return null;
}

// "Върни" (owner, 16.11.2026): takes a wrongly marked order out of "Фалшиви". Marking only sets the flag - the status is never touched -
// so the order comes back in exactly the status it had. The database trigger writes the history row (маркиране -> върната в реални,
// with the admin's e-mail); should it not have (trigger missing), the row is written here, so an undo is never unlogged.
export async function restoreFake(id: number): Promise<string | null> {
  { const denied = await fulfillmentBlock([id]); if (denied) return denied; }
  const supabase = await adminDb();
  const logRows = async () => (await supabase.from("order_status_log").select("order_id", { count: "exact", head: true }).eq("order_id", id)).count ?? 0;
  const before = await logRows();
  const { data, error } = await supabase.from("orders").update({ excluded_from_stock: false }).eq("id", id).eq("excluded_from_stock", true).select("id");
  if (error) {
    console.error("[orders] restoreFake error:", error.message);
    return error.message;
  }
  let warning: string | null = null;
  if (data?.length && (await logRows()) <= before) {
    const who = await getAdminSession();
    const { error: logErr } = await supabase.from("order_status_log").insert({
      order_id: id, old_status: "маркиране", new_status: "върната в реални",
      changed_by: who?.userId ?? null, changed_by_email: who?.email ?? null, change_number: before + 1,
    });
    if (logErr) {
      console.error("[orders] restoreFake log error:", logErr.message);
      warning = `Поръчката е върната, но записът в историята не успя: ${logErr.message}`;
    }
  }
  revalidatePath(ORDERS_PATH);
  return warning;
}

// ── Manual order creation ("Създай поръчка" — from Viber/Instagram/chat) ──────
export type ManualItemInput = { slug: string; name: string; sku: string; price: number; currency: string; quantity: number };
export type ManualOrderInput = {
  name: string;
  phone: string;
  email?: string;
  city: string;
  courier: "econt" | "home";   // office vs personal address
  address: string;             // office name OR personal address
  items: ManualItemInput[];
  /** Cash on delivery the owner typed = the GOODS only (owner 06.12.2026: the customer pays the delivery to Econt, like on the site),
   *  or null to let the server price the basket (catalogue + live promotions). The delivery fee is stored apart (shipping_cost). */
  total: number | null;
  /**
   * Замяна по рекламация: the order reference of the parcel this one replaces. The
   * customer pays nothing (COD 0) and the piece still leaves the stock, because a real
   * piece is really being shipped. Turnover is untouched: €0 adds nothing, and the
   * рекламация on the old order is the one that decides whether money went back.
   */
  replacementFor?: string | null;
  /** "Създай подобна": the order this one was made from; the note then starts with "Създадена от <ref>". */
  createdFrom?: string | null;
  /** "Създай подобна" + "Откажи старата като дубликат" (owner, 05.12.2026; ticked by default): the old order's id. It is cancelled as a
   *  duplicate (stock back, its label annulled if Econt never took it) ONLY while it is still За обаждане / За изпълнение and not paid by
   *  card; a sent / delivered / returned one is never touched (cancelAsDuplicate refuses it). */
  cancelSourceId?: number | null;
  /** "Безплатна доставка" (owner, 05.12.2026): the ONLY case where WE pay the delivery in Econt (usually our mistake: a piece our
   *  staff forgot to send). The customer pays the goods only: delivery €0, cash on delivery = goods, the label without a receiver
   *  payer (lib/shipment-split.ts freeShippingOf). Kept in raw_payload, so "Редактирай данни" cannot lose it. */
  freeShipping?: boolean;
  /** Send the customer the usual "order received" e-mail (only when ticked in the form; off by default). Never a Purchase event. */
  sendEmail?: boolean;
  notes: string;
  status: "new" | "confirmed";
};

export async function createManualOrder(input: ManualOrderInput): Promise<{ ok: boolean; message: string; ref?: string; warning?: string }> {
  // Деивид makes orders of the new women's collection only (owner, 02.12.2026); checked here, the picker only offers those
  { const g = await staffGroup(); if (g && input.items.some((i) => !productAllowed(g, String(i.slug ?? "")))) return { ok: false, message: "Можеш да добавяш само продукти от новата дамска колекция." }; }
  const name = input.name.trim();
  const phone = input.phone.trim();
  const email = (input.email ?? "").trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, message: "Имейлът не изглежда валиден" };
  if (name.length < 2)                      return { ok: false, message: "Въведи две имена" };
  if (phone.replace(/\D/g, "").length < 9)  return { ok: false, message: "Въведи валиден телефон" };
  if (!input.city.trim())                   return { ok: false, message: "Въведи град" };
  if (!input.address.trim())                return { ok: false, message: input.courier === "home" ? "Въведи адрес" : "Въведи офис на Еконт" };
  if (!input.items.length)                  return { ok: false, message: "Добави поне един продукт" };

  const supabase = await adminDb();
  const ref = `LR-${Date.now().toString(36).slice(-6).toUpperCase()}`;
  const shippingMethod = input.courier === "home" ? "Доставка чрез Еконт до адрес" : "Доставка чрез Еконт до офис";

  // Price the basket HERE, exactly as the shop prices it: the catalogue (which already
  // carries the 1+1 fixed prices) + the live sale overrides, then the same set / 1+1
  // discounts the checkout takes. The browser's numbers are never trusted — a modal left
  // open since yesterday, or a stale tab, would otherwise write last week's prices onto a
  // real order. A line whose slug is unknown (shouldn't happen: the picker only offers
  // catalogue products) keeps what it was sent, so nothing can silently become free.
  const overrides = await getPriceOverrides();
  const priced = new Map(applyOverrides(allProducts, overrides).map((p) => [p.slug, p]));
  const lines = input.items.map((i) => {
    const quantity = Math.max(1, Math.floor(Number(i.quantity ?? 1)) || 1);
    const p = i.slug ? priced.get(String(i.slug)) : undefined;
    return p
      ? { name: p.name, sku: p.sku, slug: p.slug, price: p.price, currency: p.currency, quantity, product: p }
      : { name: i.name, sku: i.sku, slug: i.slug, price: Number(i.price) || 0, currency: i.currency, quantity, product: undefined };
  });
  const gross = lines.reduce((s, l) => s + l.price * l.quantity, 0);
  const { totalDiscount } = calcBundleDiscount(
    lines.filter((l) => l.product).map((l) => ({ product: l.product!, quantity: l.quantity }))
  );
  // `goods` is the goods AFTER the discounts — that is what `subtotal` means on every
  // other order, and what the card's breakdown (and onePlusOneOfOrder) reads back.
  const goods = Math.round(Math.max(0, gross - totalDiscount) * 100) / 100;

  // Замяна: nothing is collected. The note carries the old order's number so the two
  // can always be read together on the card.
  const replaces = (input.replacementFor ?? "").trim();
  const freeReplacement = replaces.length > 0;
  const freeShipping = !freeReplacement && input.freeShipping === true;   // a замяна is free anyway (COD 0, we pay)
  const fee = freeReplacement || freeShipping ? 0 : BG_SHIPPING_EUR;
  const by = freeShipping ? ((await getAdminSession().catch(() => null))?.email ?? null) : null;
  const createdFrom = (input.createdFrom ?? "").trim().slice(0, 40);
  const notes = [
    createdFrom ? `Създадена от ${createdFrom.startsWith("#") ? createdFrom : `#${createdFrom}`}` : "",
    freeReplacement ? `Замяна по рекламация · за ${replaces} · без плащане` : "",
    freeShipping ? "Безплатна доставка (за наша сметка)" : "",
    input.notes.trim(),
  ].filter(Boolean).join(" · ");
  // The same delivery + total the row stores below (flat €5 per order, 01.12.2026): the optional customer e-mail shows exactly these.
  // Stored like a site order: total = goods + delivery, shipping_cost = delivery, so the label's cash on delivery (total − shipping_cost,
  // lib/econt-shipping-core.ts labelCodOf) is the goods only and the customer pays the delivery to Econt. A typed sum is the GOODS
  // (owner 06.12.2026: before it was read as "goods + €5" and the form showed €79 for a €74 watch).
  const typedGoods = typeof input.total === "number" && Number.isFinite(input.total) ? Math.max(0, Math.round(input.total * 100) / 100) : null;
  const codGoods = freeReplacement ? 0 : (typedGoods ?? goods);
  const shippingCost = codGoods > 0 ? fee : 0;
  const codTotal = Math.round((codGoods + shippingCost) * 100) / 100;

  // Unified model: a manual order decrements stock too. Reserve atomically BEFORE
  // insert; if the insert then fails, restock what was reserved, so a retry doesn't double-decrement.
  // Изчерпани продукти (owner 09.12.2026): a hand-made order MAY carry a piece the inventory shows at 0 (e.g. a returned piece not yet
  // entered). Only what is really in stock is reserved; the rest goes into the order WITHOUT touching the count (it never goes below 0)
  // and each such line gets a history row "Добавен изчерпан продукт: …" with who added it. The website is untouched: there stock 0 stays
  // unavailable (reserve_wallet_stock is all-or-nothing for the shop routes).
  const wanted = new Map<string, number>();
  for (const i of input.items) {
    const slug = String(i.slug ?? "");
    if (slug) wanted.set(slug, (wanted.get(slug) ?? 0) + Math.max(1, Number(i.quantity ?? 1)));
  }
  const avail = new Map<string, number>();   // only tracked slugs; an untracked one is sold without a cap (the RPC skips it)
  if (wanted.size) {
    const { data: inv, error: invErr } = await supabase.from("wallet_inventory").select("slug, stock").in("slug", [...wanted.keys()]);
    if (invErr) { console.error("[orders] manual stock read error:", invErr.message); return { ok: false, message: "Проблем с проверката на наличността, опитай пак." }; }
    for (const r of (inv ?? []) as { slug: string; stock: number }[]) avail.set(r.slug, Math.max(0, Number(r.stock) || 0));
  }
  let reserveItems: { slug: string; qty: number }[] = [];
  for (let attempt = 0; attempt < 3; attempt++) {
    reserveItems = [...wanted].map(([slug, qty]) => ({ slug, qty: avail.has(slug) ? Math.min(qty, avail.get(slug)!) : qty })).filter((x) => x.qty > 0);
    if (!reserveItems.length) break;
    let res: Awaited<ReturnType<typeof reserveStock>>;
    try { res = await reserveStock(supabase, reserveItems, { reason: "manual_order", ref, actor: await actorEmail() }); }   // + history rows
    catch (e) { console.error("[orders] manual reserve error:", e instanceof Error ? e.message : e); return { ok: false, message: "Проблем с проверката на наличността, опитай пак." }; }
    if (!res.ok) {
      // someone bought one in between: take the fresh counts and reserve again (all-or-nothing, so nothing was taken this time)
      for (const s of res.shortfall) avail.set(s.slug, Math.max(0, Number(s.available) || 0));
      reserveItems = [];
      if (attempt === 2) return { ok: false, message: "Наличността се промени точно сега, опитай пак." };
      continue;
    }
    break;
  }
  if (reserveItems.length) await refreshStockPages(reserveItems, "reserved");
  // what each line really took: the reserved units of a product are handed to its lines in order; a product without an inventory
  // row is sold without a cap (the RPC skips it), so its lines count as taken.
  const left = new Map(reserveItems.map((x) => [x.slug, x.qty]));
  const reservedFlag = (slug: string | undefined, qty: number): { stock_reserved: boolean; stock_reserved_qty?: number } => {
    const sl = String(slug ?? "");
    if (!sl || !avail.has(sl)) return { stock_reserved: true };
    const take = Math.min(Math.max(1, Number(qty) || 1), left.get(sl) ?? 0);
    left.set(sl, (left.get(sl) ?? 0) - take);
    return take >= (Math.max(1, Number(qty) || 1)) ? { stock_reserved: true } : take > 0 ? { stock_reserved: true, stock_reserved_qty: take } : { stock_reserved: false };
  };
  const soldOut = [...wanted].map(([slug, qty]) => {
    const short = qty - (reserveItems.find((x) => x.slug === slug)?.qty ?? 0);
    const nm = lines.find((l) => l.slug === slug)?.name ?? slug;
    return short > 0 ? (short > 1 ? `${nm} ×${short}` : nm) : "";
  }).filter(Boolean);

  const { error } = await supabase.from("orders").insert({
    order_ref:       ref,
    name,
    phone,
    email:           email || null,
    city:            input.city.trim(),
    address:         input.address.trim(),
    shipping_method: shippingMethod,
    courier:         input.courier,
    // stock_reserved (owner 12.12.2026): did this line really take its units? A line added at 0 did not, and its cancel / return
    // gives nothing back (lib/stock-ledger.ts heldLines); a line only partly there carries stock_reserved_qty.
    items:           lines.map((l) => ({ name: l.name, sku: l.sku, slug: l.slug, price: l.price, currency: l.currency, quantity: l.quantity, qty: l.quantity, ...reservedFlag(l.slug, l.quantity) })),
    subtotal:        freeReplacement ? 0 : goods,
    // Delivery €5 per order like the site (lib/shipping-rules.ts, 01.12.2026); a typed sum is the goods, the fee comes on top.
    shipping_cost:   shippingCost,
    // null = auto (the priced basket + delivery). A number = the owner typed it in the form.
    total:           codTotal,
    // "Безплатна доставка": read by the labels (lib/shipment-split.ts freeShippingOf), never set anywhere else
    raw_payload:     freeShipping ? { free_shipping: true, reason: "наша грешка", by, at: new Date().toISOString() } : null,
    notes:           notes || null,
    status:          input.status === "confirmed" ? "confirmed" : "new",
    call_state:      input.status === "confirmed" ? "confirmed" : "pending",
    is_manual:       true,
  });
  if (error) {
    console.error("[orders] manual create error:", error.message);
    if (reserveItems.length) await restockOrderItems(supabase, reserveItems.map((x) => ({ slug: x.slug, quantity: x.qty }) as OrderItem), { reason: "manual_order_failed", ref }); // undo only what was reserved
    return { ok: false, message: error.message };
  }
  if (soldOut.length) {
    const me = await getAdminSession().catch(() => null);
    const { data: made } = await supabase.from("orders").select("id").eq("order_ref", ref).maybeSingle();
    const oid = (made as { id?: number } | null)?.id;
    if (oid) {
      const n = (await supabase.from("order_status_log").select("order_id", { count: "exact", head: true }).eq("order_id", oid)).count ?? 0;
      const { error: logErr } = await supabase.from("order_status_log").insert(soldOut.map((t, k) => ({
        order_id: oid, old_status: "изчерпан", new_status: t,
        changed_by: me?.userId ?? null, changed_by_email: me?.email ?? null, change_number: n + 1 + k,
      })));
      if (logErr) console.error("[orders] sold-out log error:", logErr.message);
    }
  }
  revalidatePath(ORDERS_PATH);
  // Hand-made orders (and "Създай подобна", which comes through here) tell Деивид / Коко about THEIR part too, once each
  // (the claims on partner_email_sent_at / koko_email_sent_at). Was missing for manual orders before 01.12.2026.
  if (!freeReplacement || lines.length) {
    after(() => notifyPartnerOnce(ref).then(() => undefined));
    after(() => notifyKoko(ref).then(() => undefined));
  }

  // Customer e-mail: ONLY when ticked. The ordinary Bulgarian "order received" e-mail; mayEmail() stops it for a Romanian
  // recipient (a manual order is always Bulgarian, LR-…). No Meta Purchase / CAPI event is sent from the panel, ever.
  let warning: string | undefined;
  // made from / replacing a CHRONOBG order: its customer is CHRONOBG's - never a Lorenzo Ricci e-mail (owner, 02.12.2026)
  const fromRefs = [input.createdFrom, input.replacementFor].map((r) => String(r ?? "").trim()).filter(Boolean);
  let otherStore = false;
  if (input.sendEmail && email && fromRefs.length) {
    const { data: src } = await supabase.from("orders").select("source_site").in("order_ref", fromRefs);
    otherStore = ((src ?? []) as { source_site?: string | null }[]).some((r) => !isMainSite(r));
  }
  if (otherStore) warning = "Имейл до клиента НЕ е пратен: поръчката е направена от CHRONOBG поръчка (клиентът е на CHRONOBG).";
  if (input.sendEmail && email && !otherStore) {
    const lang = langOf({ order_ref: ref });
    if (mayEmail("order_confirmation", lang, "bg")) {
      const mailOrder: Record<string, unknown> = {
        orderRef: ref,
        customer: { name, officeAddress: [input.address.trim(), input.city.trim()].filter(Boolean).join(", "), shippingMethod },
        shipping: { method: shippingMethod, cost: shippingCost },
        // a замяна shows its lines at €0 (nothing is charged), never as a "discount" of the full price
        items: lines.map((l) => ({ name: l.name, slug: l.slug, price: freeReplacement ? 0 : l.price, currency: l.currency, quantity: l.quantity })),
        subtotal: freeReplacement ? 0 : goods,
        total: codTotal,
      };
      try { await sendCustomerEmail(email, buildCustomerEmail(mailOrder), customerSubjects.received(ref), { kind: "order_confirmation", lang }); }
      catch (e) { console.error("[orders] manual order e-mail failed:", e); warning = "Имейлът до клиента НЕ тръгна (поръчката е създадена)."; }
    }
  }
  // Created as "потвърдена": its Econt label(s) are made right away, exactly as after the "Потвърди" button (after(), one per parcel).
  if (input.status === "confirmed" && labelMode() !== "off") {
    const { data: made } = await supabase.from("orders").select("id").eq("order_ref", ref).maybeSingle();
    if (made) autoLabels(supabase, [Number((made as { id: number }).id)]);
  }
  // "Откажи старата като дубликат": after the new one exists, never before (a failed create leaves the old order as it was)
  if (input.cancelSourceId && createdFrom) {
    const { data: src } = await supabase.from("orders").select("id, order_ref").eq("id", input.cancelSourceId).maybeSingle();
    const srcRef = String((src as { order_ref?: string | null } | null)?.order_ref ?? "");
    if (src && srcRef && createdFrom.replace(/^#/, "") === srcRef) {
      const e = await cancelAsDuplicate(input.cancelSourceId, `Заменена от ${ref} (Създай подобна)`);
      if (e) warning = [warning, `Старата ${srcRef}: ${e}`].filter(Boolean).join(" ");
    }
  }
  return { ok: true, message: `Създадена ${ref}`, ref, warning };
}

/**
 * "Приложи" on the partner's badge: turns his latest mark into the real status with the panel's own action (stock, refunds and
 * e-mails exactly as when you press the button yourself), logged as you. Обадено has no panel equivalent.
 */
export async function applyPartnerMark(id: number): Promise<string | null> {
  { const denied = await fulfillmentBlock([id]); if (denied) return denied; }
  const supabase = await adminDb();
  const { data: o, error } = await supabase.from("orders").select("order_ref, status").eq("id", id).single();
  if (error || !o) return error?.message ?? "Поръчката липсва";
  const { data: m } = await supabase.from("partner_order_state").select("status, note").eq("order_ref", o.order_ref).maybeSingle();
  if (!m) return "Няма отметка от партньора";
  const what = applyOfMark(String(o.status), String(m.status));
  if (what === "confirm") return confirmOrder(id);
  if (what === "no_answer") return markNoAnswer(id);
  if (what === "cancel") return cancelOrder(id, "refused", `Отказано (отметка на партньора)${m.note ? ` · ${String(m.note).slice(0, 200)}` : ""}`);
  return "Няма какво да се приложи за този статус";
}
