// mail-policy: internal
import { EMAIL_IVORY, EMAIL_NAVY, emailHead, emailHeaderRow, goldButton } from "../email-layout";
import { supabaseAdmin } from "../supabase-admin";
import { sendTelegram } from "../telegram";
import { whoName } from "../admin-names";
import { money, partnerView, partnerVisible } from "./orders";
import { partnerOrderUrl, sendWithRetry } from "./email";
import { deividOrderUrl } from "./main-panel";

// A cancelled order -> the partner is told AT ONCE (owner, 01.12.2026: a customer cancelled by e-mail 20 minutes after he had spoken
// to her; he did not know and sent the parcel). ONE function, called from every place an order becomes "cancelled":
//   panel: cancelOrder / cancelPaidCardOrder / cancelOrders / cancelAsDuplicate, and cancelParcel of HIS parcel alone
//          (app/lr-panel-v8m3q/orders/actions.ts)
//   Stripe: a full refund cancels an unshipped order (app/api/stripe/webhook/route.ts)
// (An expired / failed card payment also cancels, but such an order was never his: unpaid card orders never reach him.)
//
// Split shipments (lib/shipment-split.ts, order_shipments): he hears ONLY about HIS parcel. A mixed order: the e-mail shows his lines and
// his amount, and the waybill warning is about HIS parcel's label (never Коко's). Коко's parcel cancelled alone: nothing to him.
// Only orders he could see (the SAME rule as his new-order e-mail: he has a parcel in it, partnerVisible), judged as the order
// was before the cancel (a refunded card order was paid). Once per order: the call that moves orders.cancellation_notified_at from
// NULL sends; a second press, the Stripe webhook after a panel refund, or a retry send nothing.
// What he gets: (1) an e-mail through Resend to the enabled partners with notify on (same From / list as the new-order e-mail),
// (2) a row in partner_notifications for every enabled partner -> the bell in /partner. Never throws: the cancel is already saved;
// a failure is logged on the order (cancellation_notify_error) and alerted on Telegram.

export type CancelNotifyResult = "sent" | "not-his" | "not-cancelled" | "already" | "no-recipient" | "not-found" | "failed";

type Row = Record<string, unknown>;
const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fmtSofia = (d: Date) => d.toLocaleString("bg-BG", { timeZone: "Europe/Sofia", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

const CATEGORY_BG: Record<string, string> = {
  refused: "Клиентът отказа", unreachable: "Не може да се свържем", wrong_number: "Грешен номер", duplicate: "Дублирана поръчка", other: "Друго",
};

/** Was this order ever in his list? The new-order rule, with the order as it was before the cancel (a refunded card order was paid). */
export function partnerKnewOf(row: Row): boolean {
  const ps = String(row.payment_status ?? "");
  return partnerVisible({ ...row, status: "confirmed", payment_status: ps === "refunded" ? "paid" : ps });
}

/** HIS parcel (order_shipments, ship_group 'partner'); null = no parcel rows (table not there yet / an order from before). */
export type HisParcel = { status: string; econt_shipment_number?: string | null; econt_label_status?: string | null; tracking_number?: string | null } | null;

/** The Econt waybill of HIS cancelled parcel, as he must read it. With parcel rows only his parcel counts; without, the order's own. */
export function labelWarning(row: Row, his: HisParcel = null): { level: "danger" | "info"; text: string } | null {
  const src: Record<string, unknown> = his ?? row;
  const num = String(src.econt_shipment_number ?? "").trim();
  const st = String(src.econt_label_status ?? "");
  const tracking = String(src.tracking_number ?? "").trim();
  if (his?.status === "shipped" || his?.status === "delivered") return { level: "danger", text: `Пратката вече е тръгнала (${num || tracking}). Обади се на Еконт да я спрат / върнат.` };
  if (num && st === "cancelled") return { level: "info", text: `Товарителница ${num} беше анулирана автоматично в Еконт.` };
  const n = num || tracking;
  if (n) return { level: "danger", text: `Вече има товарителница ${n}. Ако пратката не е предадена, не я давай на Еконт / анулирай товарителницата.` };
  return null;
}

export function cancelSubject(ref: string, parcelOnly = false): string {
  return parcelOnly ? `❌ ОТКАЗАНА пратка от поръчка #${ref}, НЕ изпращай пратката` : `❌ ОТКАЗАНА поръчка #${ref}, НЕ изпращай пратката`;
}

/** parcelOnly: the order still goes (Коко's part), only HIS parcel was cancelled. */
export function buildCancelEmail(row: Row, by: string, at: Date, reason: string, his: HisParcel = null, parcelOnly = false, url?: string): string {
  const v = partnerView(row);   // HIS parcel only: his lines, his amount (lib/shipment-split.ts)
  const warn = labelWarning(row, his);
  const r = (k: string, val: string, shade: boolean) =>
    `<tr${shade ? ' style="background:#faf7f1"' : ""}><td style="padding:9px 12px;font-weight:600;width:130px;vertical-align:top">${k}</td><td style="padding:9px 12px">${val}</td></tr>`;
  const items = v.items.map((i) => `${i.qty > 1 ? `${i.qty} × ` : ""}${esc(i.model)}${i.color || i.stone ? ` <span style="color:#6b6456">(${esc([i.color, i.stone].filter(Boolean).join(" · "))})</span>` : ""}${i.gift ? " · подарък" : ""}`).join("<br>");
  const warnBox = !warn ? "" : warn.level === "danger"
    ? `<div style="background:#b42318;color:#ffffff;padding:16px 18px;font-size:17px;font-weight:700;margin-bottom:12px">⚠ ${esc(warn.text)}</div>`
    : `<div style="background:#fff3e0;border:2px solid #ea7a0c;color:#7c2d12;padding:12px 16px;font-size:14px;font-weight:700;margin-bottom:12px">${esc(warn.text)}</div>`;
  return `<!DOCTYPE html><html lang="bg">${emailHead(esc(cancelSubject(v.ref)))}
<body style="margin:0;padding:16px;font-family:Arial,sans-serif;background:${EMAIL_IVORY};color:${EMAIL_NAVY}">
 <div style="max-width:600px;margin:0 auto;background:#ffffff;overflow:hidden">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${emailHeaderRow(600)}</table>
  <div style="padding:8px 20px 24px">
   ${warnBox}
   <div style="background:#fdecec;border:3px solid #b42318;color:#7a1410;padding:16px 18px;font-size:20px;font-weight:700;text-align:center">${parcelOnly ? "❌ ТВОЯТА ПРАТКА Е ОТКАЗАНА" : "❌ ПОРЪЧКАТА Е ОТКАЗАНА"}<br><span style="font-size:15px">НЕ изпращай пратката</span></div>
   ${v.mixed ? `<p style="margin:10px 0 0;font-size:13px;color:#6b4a00;background:#fff8e6;padding:8px 12px">Смесена поръчка: тук е само твоята пратка.${parcelOnly ? " Другата част (Коко) продължава." : ""}</p>` : ""}
   <table style="width:100%;border-collapse:collapse;font-size:15px;margin:18px 0 10px">
    ${r("Поръчка", `<strong>#${esc(v.ref)}</strong>`, true)}
    ${r("Клиент", esc(v.name || "-"), false)}
    ${r("Телефон", v.phone ? `<a href="tel:${esc(v.phone.replace(/\s+/g, ""))}" style="color:${EMAIL_NAVY};font-weight:700">${esc(v.phone)}</a>` : "-", true)}
    ${r("Продукти", items || "-", false)}
    ${r(v.mixed ? "Сума (твоята пратка)" : "Сума", esc(money(v.total, v.market)) + (v.payment.kind === "card" ? " (платена с карта)" : " (наложен платеж)"), true)}
    ${r("Отказана от", esc(by), false)}
    ${r("Кога", esc(fmtSofia(at)), true)}
    ${reason ? r("Причина", esc(reason), false) : ""}
   </table>
   ${goldButton(url ?? partnerOrderUrl(v.ref), "Отвори поръчката", { margin: "22px auto 0" })}
  </div>
 </div>
</body></html>`;
}

/** "Клиентът отказа · каза, че е намерила по-евтино" from cancel_category / cancel_reason. */
export function reasonText(row: Row): string {
  const cat = String(row.cancel_category ?? "");
  const why = String(row.cancel_reason ?? "").trim();
  const catText = CATEGORY_BG[cat] ?? "";
  return [catText, why && why !== cat ? why : ""].filter(Boolean).join(" · ");
}

/**
 * Tell the partner that this order is cancelled (e-mail + bell), at most once. cancelledBy: the admin's e-mail, or a word
 * ("Stripe: върнато плащане"). opts.to: a TEST address instead of the partners' e-mails (the claim and the bell row happen as usual, so
 * a test checks those too; never the real partner's inbox).
 */
export async function notifyOrderCancelled(orderId: number, cancelledBy: string | null, opts: { to?: string[] } = {}): Promise<CancelNotifyResult> {
  const sb = supabaseAdmin();
  let ref = `#${orderId}`;
  try {
    const { data, error } = await sb.from("orders").select("*").eq("id", orderId).maybeSingle();
    if (error) throw new Error(`orders: ${error.message}`);
    if (!data) return "not-found";
    const row = data as Row;
    ref = String(row.order_ref ?? ref);
    if (!partnerKnewOf(row)) return "not-his";
    // HIS parcel (no rows / no table = the order as one parcel, as before)
    let his: HisParcel = null;
    const parcels = await sb.from("order_shipments").select("ship_group, status, econt_shipment_number, econt_label_status, tracking_number").eq("order_id", orderId);
    if (!parcels.error && parcels.data?.length) {
      his = ((parcels.data as (NonNullable<HisParcel> & { ship_group: string })[]).find((x) => x.ship_group === "partner")) ?? null;
      if (!his) return "not-his";   // the order's parcels are Коко's only
    }
    const orderCancelled = row.status === "cancelled";
    const parcelOnly = !orderCancelled && his?.status === "cancelled";
    if (!orderCancelled && !parcelOnly) return "not-cancelled";

    const test = !!opts.to?.length;
    {
      if (row.cancellation_notified_at) return "already";
      const claim = await sb.from("orders").update({ cancellation_notified_at: new Date().toISOString(), cancellation_notify_error: null })
        .eq("id", orderId).is("cancellation_notified_at", null).select("id");
      if (claim.error) throw new Error(`claim: ${claim.error.message}`);
      if (!claim.data?.length) return "already";
    }

    const at = new Date();
    const by = whoName(cancelledBy);
    const reason = reasonText(row);

    // (2) the bell: one row per enabled partner (his panel shows only his own rows)
    const { data: ps, error: pErr } = await sb.from("partners").select("email, enabled, notify");
    if (pErr) throw new Error(`partners: ${pErr.message}`);
    const partners = (ps ?? []) as { email: string; enabled: boolean; notify: boolean }[];
    {
      const enabled = partners.filter((p) => p.enabled);
      if (enabled.length) {
        const warn = labelWarning(row, his);
        const body = [`${String(row.name ?? "")} · отказана от ${by}, ${fmtSofia(at)}`, reason ? `Причина: ${reason}` : "", warn?.level === "danger" ? `⚠ ${warn.text}` : ""].filter(Boolean).join("\n");
        const ins = await sb.from("partner_notifications").insert(enabled.map((p) => ({
          partner_email: p.email, order_id: orderId, order_ref: ref, type: "order_cancelled",
          title: parcelOnly ? `❌ ОТКАЗАНА твоята пратка #${ref} - НЕ изпращай` : `❌ ОТКАЗАНА #${ref} - НЕ изпращай`, body,
        })));
        if (ins.error) console.error("[partner] cancel bell row failed:", ref, ins.error.message);
      }
    }

    // (1) the e-mail
    const to = test ? opts.to! : partners.filter((p) => p.enabled && p.notify).map((p) => p.email).filter(Boolean);
    if (!to.length) return "no-recipient";
    try {
      await sendWithRetry({ to, subject: cancelSubject(ref, parcelOnly), html: buildCancelEmail(row, by, at, reason, his, parcelOnly, await deividOrderUrl(ref, !!partnerView(row).mixed, partnerOrderUrl(ref))) });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await sb.from("orders").update({ cancellation_notify_error: msg.slice(0, 500) }).eq("id", orderId);
      throw new Error(`3 опита: ${msg}`);
    }
    return "sent";
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[partner] cancel notice failed:", ref, msg);
    const t = await sendTelegram(`🚨 <b>Известието за ОТКАЗАНА поръчка към партньора не излезе</b>\nПоръчка ${ref.replace(/[<>&]/g, "")}\n${msg.replace(/[<>&]/g, "").slice(0, 400)}\nКажи му по телефона да НЕ изпраща пратката.`);
    if (!t.ok) console.error("[partner] Telegram alert failed too:", t.error);
    return "failed";
  }
}

/** For the panel actions: never awaits the e-mail on the request (it runs after the answer), never throws. */
export async function notifyCancelledMany(ids: number[], cancelledBy: string | null): Promise<void> {
  for (const id of ids) await notifyOrderCancelled(id, cancelledBy).catch((e) => console.error("[partner] cancel notice", id, e));
}
