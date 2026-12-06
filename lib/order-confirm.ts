// Confirming an order (owner, 07.12.2026: ONE function for the panel's "Потвърди" and the automatic confirmation).
// Moved here from app/lr-panel-v8m3q/orders/actions.ts unchanged in behaviour: the blocks, the conditional write, the Econt label
// (createEcontLabel - every rule of the label lives there: Преглед и тест, НП по банков път, who pays, the sender per group,
// Деивид / Коко parcels, the Еконтомат rule for card orders), the Romanian e-mail. NOT a "use server" file: nothing here can be
// called from a browser; the callers (the panel action, the cron) do their own access checks first.
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { OrderItem } from "./orders";
import { isRoOrder } from "./market";
import { hasCardMoney } from "./payments";
import { sendRoPanelMail, type RoPanelMail } from "./ro/panel-mail";
import { createEcontLabel, labelMode } from "./econt-shipping";
import { CHANGED_JUST_NOW } from "./order-conflict";

export type Snap = {
  id: number; status: string; items: OrderItem[]; ship_country: string | null; order_ref: string | null; total?: number | null;
  payment_method?: string | null; payment_status?: string | null; stripe_payment_intent?: string | null; stripe_session_id?: string | null;
  created_at?: string | null;
};

export async function snapshot(supabase: SupabaseClient, ids: number[]): Promise<Snap[]> {
  if (!ids.length) return [];
  const { data } = await supabase.from("orders").select("*").in("id", ids); // * : the payment columns exist only after stripe_payments.sql
  return (data ?? []) as Snap[];
}

// A card payment that was refunded in Stripe: the order must not be confirmed or shipped (the webhook already cancels an
// unshipped one; this stops a stale screen). Never blocks on a read problem.
export function refundedBlock(snaps: Snap[]): string | null {
  const bad = snaps.filter((o) => o.payment_status === "refunded");
  return bad.length ? `Плащането е върнато в Stripe (${bad.map((o) => o.order_ref).join(", ")}): поръчката не може да се потвърди или изпрати.` : null;
}

// A cancelled order never goes out (owner, 01.12.2026): no "shipped", no tracking number. (The Econt label itself is refused in
// lib/econt-shipping-core.ts labelBlockReason; a parcel in shipParcel.) Undo the cancel first if it really must go.
export function cancelledBlock(snaps: Snap[]): string | null {
  const bad = snaps.filter((o) => o.status === "cancelled");
  return bad.length ? `СТОП: поръчка ${bad.map((o) => o.order_ref ?? `#${o.id}`).join(", ")} е ОТКАЗАНА: не се изпраща.` : null;
}

// Romania is card only (25.10.2026): a Romanian order goes to "За изпълнение" or out to the courier ONLY with a succeeded card
// payment (Stripe). An unpaid one (an old ramburs order, or a card order whose payment never arrived) is refused here.
export function roUnpaidBlock(snaps: Snap[]): string | null {
  const bad = snaps.filter((o) => isRoOrder(o) && !hasCardMoney(o));
  return bad.length ? `СТОП: румънска поръчка ${bad.map((o) => o.order_ref ?? `#${o.id}`).join(", ")} е НЕПЛАТЕНА (няма успешно плащане с карта). Не потвърждавай и не изпращай.` : null;
}

// ── Romanian orders share this board with the Bulgarian ones. Every action that changes a Romanian order also sends the customer a
// Romanian e-mail (lib/ro/panel-mail.ts), but only when the order really moves into that state (a repeated click mails nobody) and
// never for a Bulgarian order. A mail problem never undoes the status change: it is returned as a warning text for the card. ─────
export async function notifyRo(
  supabase: SupabaseClient, before: Snap[], alreadyThere: (status: string) => boolean, mail: RoPanelMail,
): Promise<string | null> {
  const warnings: string[] = [];
  for (const o of before) {
    if (!isRoOrder(o) || alreadyThere(o.status)) continue;   // a Bulgarian order, or it was in this state already: no e-mail
    const w = await sendRoPanelMail(supabase, o.id, mail);
    if (w) warnings.push(before.length > 1 ? `${o.order_ref ?? o.id}: ${w}` : w);
  }
  return warnings.length ? warnings.join(" ") : null;
}

export type ConfirmResult = {
  wrote: boolean;            // this call moved the order to "confirmed"
  error: string | null;      // refused (blocks / changed meanwhile / no longer new) - nothing was written
  warning: string | null;    // written, but something to tell (Romanian e-mail problem)
  label?: { ok: boolean; error?: string } | null;   // labels: "await" only
};

/**
 * Потвърди: status 'confirmed' + call_state 'confirmed', then the Econt label. `token` = the optimistic lock of the panel (updated_at);
 * `onlyIfNew` (the cron) writes only while the order is still 'new' (a cancelled / already confirmed one is left alone).
 * `labels`: "after" = after the answer (the panel), "await" = wait for Econt (the cron, which reports the result).
 */
export async function confirmOrderCore(
  supabase: SupabaseClient, id: number, opts: { token?: string | null; onlyIfNew?: boolean; labels: "after" | "await" },
): Promise<ConfirmResult> {
  const before = await snapshot(supabase, [id]);
  const blocked = cancelledBlock(before) ?? refundedBlock(before) ?? roUnpaidBlock(before);
  if (blocked) return { wrote: false, error: blocked, warning: null };
  let q = supabase.from("orders").update({ status: "confirmed", call_state: "confirmed" }).eq("id", id).neq("status", "cancelled");
  if (opts.token) q = q.eq("updated_at", opts.token);
  if (opts.onlyIfNew) q = q.eq("status", "new");
  const { data, error } = await q.select("id");
  if (error) { console.error("[orders] update error:", error.message); return { wrote: false, error: error.message, warning: null }; }
  if (!data?.length) {
    const { data: now } = await supabase.from("orders").select("status, order_ref").eq("id", id).maybeSingle();
    if ((now as { status?: string } | null)?.status === "cancelled") return { wrote: false, error: cancelledBlock([now as Snap]), warning: null };
    if (opts.token) return { wrote: false, error: CHANGED_JUST_NOW, warning: null };
    if (opts.onlyIfNew) return { wrote: false, error: "вече не е нова", warning: null };
    return { wrote: false, error: null, warning: null };   // (the old patchOrder: a no-op write was not an error)
  }
  let label: ConfirmResult["label"] = null;
  if (labelMode() !== "off") {
    if (opts.labels === "await") {
      const r = await createEcontLabel(supabase, id).catch((e) => ({ ok: false as const, error: String(e) }));
      label = r.ok ? { ok: true } : { ok: false, error: "error" in r ? String(r.error) : "грешка" };
      if (!r.ok) console.warn("[orders] auto label", id, label.error);
    } else {
      after(async () => {
        const r = await createEcontLabel(supabase, id).catch((e) => ({ ok: false as const, error: String(e) }));
        if (!r.ok) console.warn("[orders] auto label", id, "error" in r ? r.error : "");
      });
    }
  }
  const warning = await notifyRo(supabase, before, (st) => st === "confirmed", { kind: "order_confirmed" });
  return { wrote: true, error: null, warning, label };
}
