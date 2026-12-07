// Авто-потвърждение на поръчки (owner, 07.12.2026) - the server half. The rules and the words are in lib/auto-confirm-rules.ts.
//
//  1. New order (BG, cash on delivery, created on/after AUTO_CONFIRM_START): evaluateOrder() runs after the answer to the customer
//     (next/server after(), so Vercel waits for it). Nekorekten.com (5 s limit) -> the result is stored ON the order
//     (risk_reports_count / risk_check_status / risk_checked_at), then every condition. All met -> 'pending' until now + DELAY,
//     else 'skipped' + the reason (the manual call list). The check did not answer -> 'checking': the cron tries again, and after
//     30 min it is 'skipped' "проверката не мина". A card order: only the check result is stored (it is confirmed by its payment).
//  2. /api/cron/auto-confirm, every 5 min (runAutoConfirm): picks up new orders the step above never reached (state NULL) and the
//     'checking' ones, then confirms the due 'pending' ones THROUGH confirmOrderCore - the very function of the panel's "Потвърди"
//     (lib/order-confirm.ts): same blocks, same Econt label with all its rules. A second order of the same customer meanwhile ->
//     both back to the call list. A cancelled order is never touched (only status 'new' is ever written).
//  3. "Спри авто" (stopAutoConfirm): back to the call list at once.
// Every automatic step writes a history row with "система" as the actor.
import type { SupabaseClient } from "@supabase/supabase-js";
import { normPhone } from "./customer-risk-shared";
import { getRiskMap } from "./customer-risk";
import { checkCustomer, nekorektenConfigured, autoConfirmStartIso } from "./nekorekten";
import { confirmOrderCore } from "./order-confirm";
import { isRoOrder } from "./market";
import { isPendingPayment, isUnpaidCardAttempt } from "./order-status";
import { autoSkipReason, staffCallLine, AUTO_CONFIRM_ON, CHECK_GIVE_UP_MIN, DEFAULT_AUTO_CONFIRM_DELAY_MIN, DEFAULT_AUTO_CONFIRM_MAX_EUR, isAutoPending } from "./auto-confirm-rules";

const CHECK_TIMEOUT_MS = 5_000;
/** false (owner 07.12.2026): the Nekorekten result, our own history, the hand mark and the sum are shown, but do not block. */
export const NEKOREKTEN_BLOCKS = false;
export const SYSTEM = "система";

const envNum = (name: string, dflt: number) => {
  const n = Number((process.env[name] ?? "").trim());
  const raw = (process.env[name] ?? "").trim();
  return raw !== "" && Number.isFinite(n) && n >= 0 ? n : dflt;
};
export const autoConfirmSettings = () => ({
  startIso: autoConfirmStartIso(),
  maxEur: envNum("AUTO_CONFIRM_MAX_EUR", DEFAULT_AUTO_CONFIRM_MAX_EUR),
  delayMin: envNum("AUTO_CONFIRM_DELAY_MIN", DEFAULT_AUTO_CONFIRM_DELAY_MIN),
});

type Row = {
  id: number; order_ref: string | null; name: string | null; phone: string | null; email: string | null; city: string | null;
  address: string | null; shipping_method: string | null; econt_office_code?: string | null; total: number | null;
  status: string; created_at: string; call_attempts?: number | null; payment_method?: string | null; payment_status?: string | null;
  stripe_payment_intent?: string | null; ship_country?: string | null; is_international?: boolean | null; is_manual?: boolean | null;
  excluded_from_stock?: boolean | null; source_site?: string | null;
  auto_confirm_state?: string | null; auto_confirm_at?: string | null; auto_confirm_skip_reason?: string | null;
  risk_reports_count?: number | null; risk_check_status?: string | null; risk_checked_at?: string | null;
};

/** One history row (order_status_log), actor "система". */
export async function logSystem(sb: SupabaseClient, orderId: number, what: string, text: string): Promise<void> {
  const { count } = await sb.from("order_status_log").select("order_id", { count: "exact", head: true }).eq("order_id", orderId);
  const { error } = await sb.from("order_status_log").insert({
    order_id: orderId, old_status: what, new_status: text.slice(0, 300), changed_by: null, changed_by_email: SYSTEM, change_number: (count ?? 0) + 1,
  });
  if (error) console.error("[auto-confirm] history write failed:", error.message);
}

const isCardOrder = (o: Row) => (o.payment_method ?? "") === "card";

/** Outside the scheme altogether: Romania, international, a manual / CHRONOBG order, a fake. Its reason, or null. */
function outsideReason(o: Row): string | null {
  if (isRoOrder(o as never) || o.is_international) return "поръчка извън България";
  if (o.is_manual) return "ръчно въведена поръчка";
  if ((o.source_site ?? "lorenzo-ricci") !== "lorenzo-ricci") return "поръчка от друг сайт";
  if (o.excluded_from_stock) return "маркирана като фалшива";
  return null;
}

/** Other orders of the same phone OR e-mail created within 24 h before this one, or any time after it (unpaid card attempts never count). */
async function otherOrdersOf(sb: SupabaseClient, o: Row): Promise<Row[]> {
  const from = new Date(Date.parse(o.created_at) - 24 * 3_600_000).toISOString();
  const { data, error } = await sb.from("orders").select("*").gte("created_at", from).neq("id", o.id).order("created_at", { ascending: true }).limit(2000);
  if (error) throw new Error(error.message);
  const phone = normPhone(o.phone);
  const mail = String(o.email ?? "").trim().toLowerCase();
  return ((data ?? []) as Row[]).filter((x) => !isPendingPayment(x as never) && !isUnpaidCardAttempt(x as never)
    && ((phone && normPhone(x.phone) === phone) || (mail && String(x.email ?? "").trim().toLowerCase() === mail)));
}

async function setState(sb: SupabaseClient, id: number, patch: Record<string, unknown>, onlyNew = true): Promise<boolean> {
  let q = sb.from("orders").update(patch).eq("id", id);
  if (onlyNew) q = q.eq("status", "new");
  const { data, error } = await q.select("id");
  if (error) { console.error("[auto-confirm] write failed:", error.message); return false; }
  return !!data?.length;
}

export type EvalOutcome = { state: "pending" | "skipped" | "checking" | "recorded" | "ignored"; reason?: string | null };

/**
 * Evaluate ONE order (the new-order step and the cron's safety net). Never throws. `giveUp` = the check failed for 30 min: manual.
 * Only an order still 'new' (or a card order) with no decision yet is written.
 */
export async function evaluateOrder(sb: SupabaseClient, orderId: number): Promise<EvalOutcome> {
  try {
    const { data } = await sb.from("orders").select("*").eq("id", orderId).maybeSingle();
    const o = data as Row | null;
    if (!o) return { state: "ignored", reason: "няма я" };
    const s = autoConfirmSettings();
    if (Date.parse(o.created_at) < Date.parse(s.startIso)) return { state: "ignored", reason: "стара поръчка" };   // never touched
    if (o.auto_confirm_state && o.auto_confirm_state !== "checking") return { state: "ignored", reason: "вече решено" };
    const card = isCardOrder(o);
    if (!card && o.status !== "new") return { state: "ignored", reason: "не е нова" };

    const outside = outsideReason(o);
    if (outside && !card && AUTO_CONFIRM_ON) {
      await setState(sb, o.id, { auto_confirm_state: "skipped", auto_confirm_skip_reason: outside });
      return { state: "skipped", reason: outside };
    }

    // 1. Nekorekten.com - stored on the order. A cached answer (same phone, last 7 days) counts; a recent failure is retried.
    const chk = nekorektenConfigured()
      ? await checkCustomer(sb, o.phone, o.email, { timeoutMs: CHECK_TIMEOUT_MS, retryFailed: true })
      : { status: "failed" as const, error: "NEKOREKTEN_API_KEY не е зададен" };
    const ok = chk.status === "checked" || chk.status === "cached";
    const riskPatch = ok
      ? { risk_reports_count: chk.count ?? 0, risk_check_status: "ok", risk_checked_at: chk.checkedAt ?? new Date().toISOString() }
      : { risk_check_status: "failed", risk_checked_at: new Date().toISOString() };

    if (card) {   // confirmed by its payment: the result is only recorded
      await setState(sb, o.id, riskPatch, false);
      return { state: "recorded" };
    }
    // Automatic confirmation OFF (owner 07.12.2026 evening): the check is information only. 'manual' = checked, nothing decided (the
    // cron no longer picks it up); an unanswered check is retried for CHECK_GIVE_UP_MIN like before, then left as 'manual'.
    if (!AUTO_CONFIRM_ON) {
      const ageMin = (Date.now() - Date.parse(o.created_at)) / 60_000;
      const done = ok || ageMin >= CHECK_GIVE_UP_MIN || !!outside;
      await setState(sb, o.id, { ...riskPatch, auto_confirm_state: done ? "manual" : "checking", auto_confirm_skip_reason: null });
      return { state: "recorded" };
    }
    if (!ok && NEKOREKTEN_BLOCKS) {
      const ageMin = (Date.now() - Date.parse(o.created_at)) / 60_000;
      if (ageMin >= CHECK_GIVE_UP_MIN) {
        // the reason says WHY when it is Nekorekten's limit (07.12.2026: "100 за последните 24 часа" was hit)
        const why = /HTTP 429|лимит/.test(chk.error ?? "") ? "проверката не мина (лимитът на Nekorekten е изчерпан)" : "проверката не мина";
        await setState(sb, o.id, { ...riskPatch, auto_confirm_state: "skipped", auto_confirm_skip_reason: why });
        return { state: "skipped", reason: why };
      }
      await setState(sb, o.id, { ...riskPatch, auto_confirm_state: "checking", auto_confirm_skip_reason: null });
      return { state: "checking", reason: chk.error ?? null };
    }

    // 2. our own history (непотърсени / отказани / върнати, the manual mark) - the same numbers as the red badge
    const risk = (await getRiskMap(sb, [String(o.phone ?? "")]))[String(o.phone ?? "").trim()] ?? null;
    const ownIncidents = risk ? risk.uncollected + risk.refused + risk.returnedOther : 0;

    // 3. the same customer's other orders
    const others = await otherOrdersOf(sb, o);

    // Owner 07.12.2026 (2nd day): "вкарвай ги за изпълнение веднага, независимо от некоректен статуса". Nekorekten (failed or
    // reports), our own incidents, the hand mark and the sum no longer keep an order manual - they stay visible on the card (pill,
    // red badge). What still keeps it manual: an address / phone / name the parcel cannot go out with, and a second order.
    const reason = autoSkipReason({
      checkOk: true,
      reports: NEKOREKTEN_BLOCKS ? (chk.count ?? 0) : 0,
      ownIncidents: NEKOREKTEN_BLOCKS ? ownIncidents : 0,
      manualFlag: NEKOREKTEN_BLOCKS ? !!risk?.manual?.flagged : false,
      phone: o.phone, name: o.name, total: Number(o.total ?? 0),
      delivery: o, otherOrders24h: others.length, callAttempts: Number(o.call_attempts ?? 0),
      maxEur: NEKOREKTEN_BLOCKS ? s.maxEur : Number.POSITIVE_INFINITY,
    });
    if (reason) {
      await setState(sb, o.id, { ...riskPatch, auto_confirm_state: "skipped", auto_confirm_skip_reason: reason });
      // a second order while the first one waits: the first goes back to the call list too
      for (const x of others.filter((x) => isAutoPending(x))) await backToManual(sb, x.id, "втора поръчка от същия клиент");
      return { state: "skipped", reason };
    }
    const due = new Date(Date.now() + s.delayMin * 60_000).toISOString();
    const wrote = await setState(sb, o.id, { ...riskPatch, auto_confirm_state: "pending", auto_confirm_at: due, auto_confirm_skip_reason: null });
    return wrote ? { state: "pending" } : { state: "ignored", reason: "междувременно променена" };
  } catch (e) {
    console.error("[auto-confirm] evaluate", orderId, e instanceof Error ? e.message : e);
    return { state: "ignored", reason: "грешка" };
  }
}

/** The new-order step (app/api/order): by reference, after the answer. */
export async function evaluateNewOrder(sb: SupabaseClient, orderRef: string): Promise<EvalOutcome> {
  const { data } = await sb.from("orders").select("id").eq("order_ref", orderRef).limit(1);
  const id = (data?.[0] as { id?: number } | undefined)?.id;
  if (!id) return { state: "ignored", reason: "няма я" };
  const r = await evaluateOrder(sb, id);
  // no waiting time (owner 07.12.2026: "веднага"): confirmed right here, through the same step as the cron (label included)
  if (AUTO_CONFIRM_ON && r.state === "pending" && autoConfirmSettings().delayMin === 0) await runAutoConfirm(sb, { maxEvaluate: 0, maxConfirm: 3 });
  return r;
}

async function backToManual(sb: SupabaseClient, id: number, reason: string): Promise<void> {
  const { data } = await sb.from("orders").update({ auto_confirm_state: "skipped", auto_confirm_skip_reason: reason })
    .eq("id", id).eq("status", "new").eq("auto_confirm_state", "pending").select("id");
  if (data?.length) await logSystem(sb, id, "авто-потвърждение", `спряно: ${reason}`);
}

/** "Спри авто": back to the call list at once. The caller checked the admin's access. */
export async function stopAutoConfirm(sb: SupabaseClient, id: number, who: string): Promise<string | null> {
  const { data, error } = await sb.from("orders").update({ auto_confirm_state: "stopped", auto_confirm_skip_reason: `спряно ръчно (${who})` })
    .eq("id", id).eq("status", "new").in("auto_confirm_state", ["pending", "checking"]).select("id");
  if (error) return error.message;
  if (!data?.length) return "Поръчката вече не чака авто-потвърждение.";
  return null;
}

export type CronRun = { evaluated: number; confirmed: string[]; backToManual: string[]; labelErrors: string[]; skipped: number };

/** /api/cron/auto-confirm (every 5 min). `maxConfirm` keeps one run inside the function's time limit. */
export async function runAutoConfirm(sb: SupabaseClient, opts: { maxConfirm?: number; maxEvaluate?: number } = {}): Promise<CronRun> {
  const out: CronRun = { evaluated: 0, confirmed: [], backToManual: [], labelErrors: [], skipped: 0 };
  const s = autoConfirmSettings();

  // a) safety net: new orders since the start with no decision (the new-order step never ran) or still 'checking'
  const { data: open } = await sb.from("orders").select("id, auto_confirm_state, created_at, status, payment_method")
    .gte("created_at", s.startIso).eq("status", "new").or("auto_confirm_state.is.null,auto_confirm_state.eq.checking").or("payment_method.is.null,payment_method.neq.card")
    .lt("created_at", new Date(Date.now() - 90_000).toISOString())   // give the new-order step its time first
    .order("created_at", { ascending: false }).limit(opts.maxEvaluate ?? 8);
  if ((opts.maxEvaluate ?? 8) > 0) for (const r of (open ?? []) as { id: number }[]) { await evaluateOrder(sb, r.id); out.evaluated++; }

  // b) the due ones (none while the automatic confirmation is off: nothing is ever 'pending')
  if (!AUTO_CONFIRM_ON) return out;
  const { data: due } = await sb.from("orders").select("*").eq("status", "new").eq("auto_confirm_state", "pending")
    .lte("auto_confirm_at", new Date().toISOString()).order("auto_confirm_at", { ascending: true }).limit(opts.maxConfirm ?? 6);
  for (const o of (due ?? []) as Row[]) {
    const ref = o.order_ref ?? `#${o.id}`;
    // a second order of the same customer came while it waited -> both to the call list
    const others = (await otherOrdersOf(sb, o)).filter((x) => x.status !== "cancelled" || x.auto_confirm_state === "pending");
    if (others.length) {
      await backToManual(sb, o.id, "втора поръчка от същия клиент");
      for (const x of others.filter((x) => isAutoPending(x))) await backToManual(sb, x.id, "втора поръчка от същия клиент");
      out.backToManual.push(ref);
      continue;
    }
    if (Number(o.call_attempts ?? 0) > 0) { await backToManual(sb, o.id, "вече е звънено"); out.backToManual.push(ref); continue; }
    // claim it (only one cron run may confirm it), then the SAME confirmation as the panel's button
    const { data: claimed } = await sb.from("orders").update({ auto_confirm_state: "done", auto_confirm_at: new Date().toISOString() })
      .eq("id", o.id).eq("status", "new").eq("auto_confirm_state", "pending").select("id");
    if (!claimed?.length) { out.skipped++; continue; }
    const r = await confirmOrderCore(sb, o.id, { onlyIfNew: true, labels: "await" });
    if (!r.wrote) {
      // refused (cancelled meanwhile, refunded...) - nothing confirmed; never left as "done"
      await sb.from("orders").update({ auto_confirm_state: "skipped", auto_confirm_skip_reason: `не е потвърдена: ${r.error ?? "—"}` }).eq("id", o.id).eq("auto_confirm_state", "done");
      out.skipped++;
      continue;
    }
    await logSystem(sb, o.id, "авто-потвърждение", "потвърдена автоматично (Nekorekten: 0 сигнала, всички условия)");
    // Econt refused the RECEIVER's address (07.12.2026: an e-mail typed in the address field): nobody was told to call, so the order
    // goes straight back to the call list. A place Econt has suspended is NOT this case (it is retried automatically).
    const lerr = r.label && !r.label.ok ? String(r.label.error ?? "") : "";
    if (lerr && /получател/i.test(lerr) && !/преустановен/i.test(lerr)) {
      const why = "Еконт не прие адреса – звънни за точен адрес";
      const { data: back } = await sb.from("orders").update({ status: "new", call_state: "pending", auto_confirm_state: "skipped", auto_confirm_skip_reason: why })
        .eq("id", o.id).eq("status", "confirmed").select("id");
      if (back?.length) {
        await logSystem(sb, o.id, "авто-потвърждение", `върната за обаждане: ${lerr.slice(0, 160)}`);
        out.skipped++;
        continue;
      }
    }
    out.confirmed.push(ref);
    if (r.label && !r.label.ok) out.labelErrors.push(`${ref}: ${r.label.error}`);
  }
  return out;
}

/** "Авто – не звъни" / "Звънни – причина" for the new-order e-mails to Коко / Деивид. null = cannot tell (columns missing): no line. */
export async function callLineOf(sb: SupabaseClient, ref: string): Promise<string | null> {
  const { data, error } = await sb.from("orders").select("auto_confirm_state, auto_confirm_skip_reason, created_at, payment_method").eq("order_ref", ref).maybeSingle();
  if (error || !data) return null;
  return staffCallLine(data as Parameters<typeof staffCallLine>[0], Date.parse(autoConfirmSettings().startIso));
}
