// mail-policy: internal
// Коко's new-order e-mail (owner, 01.12.2026). Internal, Bulgarian, to ONE address: env KOKO_NOTIFY_EMAIL.
// WHEN: the same moments as Деивид's partner e-mail (lib/partner/email.ts):
//   - cash on delivery: right after the order is saved (/api/order, after the response);
//   - card: only once the payment is confirmed (lib/payment-notify.ts, which runs once per paid order).
// WHICH orders: at least one paid line that is NOT a women's-collection piece (watches, crocodile goods, men's jewellery, card
// holders ...). Mixed orders too. Women's-jewellery-only orders are Деивид's -> nothing here. Never: fake / test
// (excluded_from_stock), international leads, an open / failed card attempt.
// WHAT: products + qty (gifts included), name, phone, office / address, cash on delivery or paid by card, amount to collect,
// a button to his screen. NO turnover, profit, ROAS or any statistics. Never the customer's e-mail.
// Never throws, never blocks the order: KOKO_NOTIFY_EMAIL missing -> a warning in the log, nothing else.

import { EMAIL_IVORY, EMAIL_NAVY, emailHead, emailHeaderRow, goldButton } from "./email-layout";
import { SITE_ORIGIN } from "./meta-capi";
import { supabaseAdmin } from "./supabase-admin";
import { sendWithRetry } from "./partner/email";
import { PARTNER_ORDER_COLUMNS, isCardRow, isCollectionLine, isRoRow, money, partnerView, type PartnerOrderView } from "./partner/orders";

type Row = Record<string, unknown>;
const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** His screen ("За пращане днес"), scrolled to this order once it is confirmed (the fulfillment role can open nothing else). */
export const kokoOrderUrl = (ref: string) => `${SITE_ORIGIN}/lr-panel-v8m3q/za-prashtane#parcel-${encodeURIComponent(ref)}`;

/** Is this order Коко's? At least one paid non-women's-jewellery line, and a real order. Pure. */
export function kokoGets(row: Row): boolean {
  const lines = (Array.isArray(row.items) ? row.items : []) as Row[];
  const paid = lines.filter((l) => l && !l.gift && Number(l.quantity ?? l.qty ?? 1) > 0);
  if (!paid.some((l) => !isCollectionLine(l))) return false;
  if (row.excluded_from_stock === true) return false;                       // fake / test
  if (row.is_international === true && !isRoRow(row)) return false;         // international leads (Dubai)
  if (String(row.status ?? "") === "pending_payment") return false;
  if (isCardRow(row) && row.payment_status !== "paid") return false;
  return true;
}

export function kokoSubject(v: PartnerOrderView): string {
  const paid = v.items.filter((i) => !i.gift);
  const first = paid[0] ?? v.items[0];
  const more = v.items.length - 1;
  return `Нова поръчка ${v.ref} – ${first ? first.model : "продукт"}${more > 0 ? ` (+${more})` : ""}`;
}

export function buildKokoEmail(v: PartnerOrderView): string {
  const card = v.payment.kind === "card";
  const badge = card
    ? `<div style="background:#e7f6ec;border:2px solid #16a34a;color:#14532d;padding:16px 18px;font-size:18px;font-weight:700;text-align:center">✅ ПЛАТЕНО С КАРТА — не се събира нищо</div>`
    : `<div style="background:#fff3e0;border:2px solid #ea7a0c;color:#7c2d12;padding:16px 18px;font-size:18px;font-weight:700;text-align:center">💵 НАЛОЖЕН ПЛАТЕЖ — ${esc(money(v.payment.collect, v.market))} за събиране</div>`;
  const row = (k: string, val: string, shade: boolean) =>
    `<tr${shade ? ' style="background:#faf7f1"' : ""}><td style="padding:9px 12px;font-weight:600;width:130px;vertical-align:top">${k}</td><td style="padding:9px 12px">${val}</td></tr>`;
  const lines = v.items.map((i) => `<tr>
      <td style="padding:9px 12px;border-bottom:1px solid #e5e7eb"><strong>${esc(i.model)}</strong>${i.gift ? ' <span style="color:#047857;font-size:13px">· подарък</span>' : ""}${i.color || i.stone ? `<br><span style="color:#6b6456;font-size:13px">${esc([i.color, i.stone].filter(Boolean).join(" · "))}</span>` : ""}</td>
      <td style="padding:9px 12px;border-bottom:1px solid #e5e7eb;text-align:center;font-weight:700">${i.qty}</td>
    </tr>`).join("");

  return `<!DOCTYPE html><html lang="bg">${emailHead(esc(kokoSubject(v)))}
<body style="margin:0;padding:16px;font-family:Arial,sans-serif;background:${EMAIL_IVORY};color:${EMAIL_NAVY}">
 <div style="max-width:600px;margin:0 auto;background:#ffffff;overflow:hidden">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${emailHeaderRow(600)}</table>
  <div style="padding:8px 20px 24px">
   ${badge}
   <p style="margin:18px 0 6px;font-size:13px;color:#6b6456">Поръчка <strong style="color:${EMAIL_NAVY}">${esc(v.ref)}</strong></p>
   <table style="width:100%;border-collapse:collapse;font-size:15px;margin:8px 0 20px">
    ${row("Клиент", esc(v.name || "-"), true)}
    ${row("Телефон", v.phone ? `<a href="tel:${esc(v.phone.replace(/\s+/g, ""))}" style="color:${EMAIL_NAVY};font-weight:700">${esc(v.phone)}</a>` : "-", false)}
    ${row("Доставка", `${esc(v.delivery.courier)} - ${v.delivery.office ? "до офис / автомат" : "до адрес"}`, true)}
    ${row(v.delivery.office ? "Офис" : "Адрес", esc(v.delivery.place || "-"), false)}
    ${row("Плащане", card ? "Платено с карта" : "Наложен платеж", true)}
    ${row("За събиране", `<strong>${esc(money(v.payment.collect, v.market))}</strong>`, false)}
   </table>
   <table style="width:100%;border-collapse:collapse;font-size:14px">
    <thead><tr style="background:${EMAIL_IVORY}"><th style="padding:9px 12px;text-align:left">Продукт</th><th style="padding:9px 12px">Бр.</th></tr></thead>
    <tbody>${lines}</tbody>
   </table>
   ${goldButton(kokoOrderUrl(v.ref), "Отвори в панела", { margin: "24px auto 0" })}
  </div>
 </div>
</body></html>`;
}

export type KokoNotifyResult = "sent" | "not-his" | "no-address" | "not-found" | "failed";

/** Коко's e-mail of one saved order. Never throws. opts.to: tests only (a test address, never his real one). */
export async function notifyKoko(ref: string, opts: { to?: string } = {}): Promise<KokoNotifyResult> {
  try {
    const { data: row, error } = await supabaseAdmin().from("orders").select(`${PARTNER_ORDER_COLUMNS}, excluded_from_stock`).eq("order_ref", ref).maybeSingle();
    if (error) throw new Error(`orders: ${error.message}`);
    if (!row) return "not-found";
    const r = row as Row;
    if (!kokoGets(r)) return "not-his";
    const to = (opts.to ?? process.env.KOKO_NOTIFY_EMAIL ?? "").trim();
    if (!to) {
      console.warn("[koko] KOKO_NOTIFY_EMAIL is not set: no e-mail to Коко for", ref);
      return "no-address";
    }
    const v = partnerView(r);
    await sendWithRetry({ to: [to], subject: kokoSubject(v), html: buildKokoEmail(v) });
    return "sent";
  } catch (e) {
    console.error("[koko] e-mail failed:", ref, e instanceof Error ? e.message : e);
    return "failed";
  }
}
