// mail-policy: internal
// Коко's order e-mail (owner, 01.12.2026). Not a customer e-mail: Bulgarian text to ONE team address, env KOKO_NOTIFY_EMAIL.
// Sent at the same moment as the partner e-mail (lib/partner/email.ts): cash on delivery right after the order is saved (/api/order),
// card only once the payment is confirmed (lib/payment-notify.ts, which runs once per paid order).
// WHO: an order with at least one "main" line - anything that is NOT a women's-collection piece (watches, crocodile leather, men's
// jewellery, cardholders ...). The same isCollectionLine as the partner and as Коко's panel view (lib/fulfillment-filter.ts), so a mixed
// order goes to BOTH (he ships it), an order of women's jewellery only goes to the partner only. Fake / test orders get nothing.
// WHAT: HIS PARCEL only (lib/shipment-split.ts, 01.12.2026): his products and quantities (gifts too), name, phone, office / address,
// cash on delivery or paid by card, the amount HIS parcel collects (the €5 delivery is on his), "Смесена поръчка — другата част се праща
// отделно" when Деивид ships the rest, and a button to the order in the panel. Never Деивид's lines or amount; never revenue, profit,
// ROAS or other figures. Never throws: the order is saved either way.
// ONCE per order: the claim on orders.koko_email_sent_at (supabase/order_shipments.sql) before sending; before that column exists
// it is sent without the claim, as it always was (the callers fire once per order).
import { EMAIL_IVORY, EMAIL_NAVY, emailHead, emailHeaderRow, goldButton } from "../email-layout";
import { callLineOf } from "@/lib/auto-confirm";
import { staffCallBoxHtml } from "@/lib/auto-confirm-rules";
import { SITE_ORIGIN } from "../meta-capi";
import { supabaseAdmin } from "../supabase-admin";
import { hasMainLines } from "../fulfillment-filter";
import { sendWithRetry } from "../partner/email";
import { PARTNER_ORDER_COLUMNS, money, partnerView, type PartnerOrderView } from "../partner/orders";

type Row = Record<string, unknown>;
const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fmtDate = (d: string) => new Date(d).toLocaleString("bg-BG", { timeZone: "Europe/Sofia", dateStyle: "short", timeStyle: "short" });

export const KOKO_ENV = "KOKO_NOTIFY_EMAIL";
export const kokoOrderUrl = (ref: string) => `${SITE_ORIGIN}/lr-panel-v8m3q/orders?order=${encodeURIComponent(ref)}`;

export type KokoSkip = "not-main" | "fake" | "not-paid";

/** A test order by its name / note: the words of the revenue audit (lib/revenue-audit.ts), as whole words. A checkout order is marked
 *  "Фалшива" (excluded_from_stock) only later in the panel, so at the moment of the e-mail this is what tells a test order apart.
 *  Letter boundaries instead of \b: in JavaScript \b only knows Latin letters, so /\bтест\b/ never matches "Тест Поръчка". */
export const TEST_RE = /(?<!\p{L})(test|тест|проба|fake)(?!\p{L})/iu;

/** Why Коко gets NO e-mail for this saved order, or null when he gets one. Pure (the test uses it on plain rows). */
export function kokoSkipReason(row: Row): KokoSkip | null {
  if (row.excluded_from_stock === true) return "fake";                                   // marked fake / test
  if (TEST_RE.test(String(row.name ?? "")) || TEST_RE.test(String(row.notes ?? ""))) return "fake";
  if (String(row.status ?? "") === "pending_payment") return "not-paid";
  if (row.payment_method === "card" && row.payment_status !== "paid") return "not-paid"; // an open / failed card attempt is no order
  if (!hasMainLines({ items: Array.isArray(row.items) ? (row.items as never) : [] })) return "not-main"; // women's jewellery only -> partner
  return null;
}

/** Коко's view of an order: HIS parcel only (lines, amount, the mixed note). The e-mail and the test use the same. */
export const kokoView = (row: Row): PartnerOrderView => partnerView(row, undefined, undefined, "fulfillment");

/** „Нова поръчка LR-XXXX – <продукт> (+N)": the first paid line, N = the other lines (gifts included). */
export function kokoSubject(v: PartnerOrderView): string {
  const first = v.items.find((i) => !i.gift) ?? v.items[0];
  const others = v.items.length - (first ? 1 : 0);
  return `Нова поръчка ${v.ref} – ${first?.model || "продукт"}${others > 0 ? ` (+${others})` : ""}`;
}

export function buildKokoOrderEmail(v: PartnerOrderView): string {
  const card = v.payment.kind === "card";
  const badge = card
    ? `<div style="background:#e7f6ec;border:2px solid #16a34a;color:#14532d;padding:16px 18px;font-size:18px;font-weight:700;text-align:center">✅ ПЛАТЕНО С КАРТА — не се събира нищо</div>`
    : `<div style="background:#fff3e0;border:2px solid #ea7a0c;color:#7c2d12;padding:16px 18px;font-size:18px;font-weight:700;text-align:center">💵 НАЛОЖЕН ПЛАТЕЖ — ${esc(money(v.payment.collect, v.market))} за събиране</div>`;
  const row = (k: string, val: string, shade: boolean) =>
    `<tr${shade ? ' style="background:#faf7f1"' : ""}><td style="padding:9px 12px;font-weight:600;width:130px;vertical-align:top">${k}</td><td style="padding:9px 12px">${val}</td></tr>`;
  const lines = v.items.map((i) => `<tr>
      <td style="padding:9px 12px;border-bottom:1px solid #e5e7eb"><strong>${esc(i.model)}</strong>${i.gift ? ' <span style="color:#047857;font-size:13px">· подарък</span>' : ""}${i.collection ? ' <span style="color:#b08a3e;font-size:12px">· дамска колекция</span>' : ""}${i.color || i.stone ? `<br><span style="color:#6b6456;font-size:13px">${esc([i.color, i.stone].filter(Boolean).join(" · "))}</span>` : ""}${i.sku ? `<br><span style="color:#9a937f;font-size:12px">${esc(i.sku)}</span>` : ""}</td>
      <td style="padding:9px 12px;border-bottom:1px solid #e5e7eb;text-align:center;font-weight:700">${i.qty}</td>
    </tr>`).join("");
  const url = kokoOrderUrl(v.ref);
  return `<!DOCTYPE html><html lang="bg">${emailHead(esc(kokoSubject(v)))}
<body style="margin:0;padding:16px;font-family:Arial,sans-serif;background:${EMAIL_IVORY};color:${EMAIL_NAVY}">
 <div style="max-width:600px;margin:0 auto;background:#ffffff;overflow:hidden">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${emailHeaderRow(600)}</table>
  <div style="padding:8px 20px 24px">
   ${badge}${v.callLine ? staffCallBoxHtml(v.callLine) : ""}
   ${v.mixed ? `<div data-testid="koko-mixed" style="background:#fff8e6;border:1px solid #e8c37a;color:#6b4a00;padding:10px 14px;font-size:15px;margin-top:8px">${esc(v.mixed)}</div>` : ""}
   <p style="margin:18px 0 6px;font-size:13px;color:#6b6456">Поръчка <strong style="color:${EMAIL_NAVY}">${esc(v.ref)}</strong> · ${esc(fmtDate(v.createdAt))}</p>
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
   ${goldButton(url, "Отвори в панела", { margin: "24px auto 0" })}
  </div>
 </div>
</body></html>`;
}

export type KokoNotifyResult = "sent" | KokoSkip | "no-address" | "not-found" | "already-sent" | "failed";

/**
 * Коко's e-mail of one saved order. Reads the SAVED row (a card order is checked for PAID here as well). Never throws; a failure
 * is only logged (the order is saved either way). opts.to: tests only (a test address, never the real one).
 */
export async function notifyKoko(ref: string, opts: { to?: string[] } = {}): Promise<KokoNotifyResult> {
  try {
    const to = opts.to ?? [(process.env[KOKO_ENV] ?? "").trim()].filter(Boolean);
    const sb = supabaseAdmin();
    let { data: row, error } = await sb.from("orders").select(`${PARTNER_ORDER_COLUMNS}, excluded_from_stock, notes, koko_email_sent_at`).eq("order_ref", ref).maybeSingle();
    const claimable = !error;
    if (error && /koko_email_sent_at/.test(error.message)) ({ data: row, error } = await sb.from("orders").select(`${PARTNER_ORDER_COLUMNS}, excluded_from_stock, notes`).eq("order_ref", ref).maybeSingle());
    if (error) throw new Error(`orders: ${error.message}`);
    if (!row) return "not-found";
    const skip = kokoSkipReason(row as Row);
    if (skip) return skip;
    if (!to.length) {
      console.warn(`[koko] ${KOKO_ENV} not set - no e-mail for ${ref}`);
      return "no-address";
    }
    if (claimable && !opts.to) {
      if ((row as Row).koko_email_sent_at) return "already-sent";
      const claim = await sb.from("orders").update({ koko_email_sent_at: new Date().toISOString() }).eq("order_ref", ref).is("koko_email_sent_at", null).select("order_ref");
      if (claim.error) throw new Error(`claim: ${claim.error.message}`);
      if (!claim.data?.length) return "already-sent";
    }
    const v = kokoView(row as Row);
    v.callLine = await callLineOf(sb, ref).catch(() => null);
    try {
      await sendWithRetry({ to, subject: kokoSubject(v), html: buildKokoOrderEmail(v) });
    } catch (e) {
      // not sent: give the claim back, so a later call may try again
      if (claimable && !opts.to) await sb.from("orders").update({ koko_email_sent_at: null }).eq("order_ref", ref);
      throw e;
    }
    return "sent";
  } catch (e) {
    console.error("[koko] e-mail failed:", ref, e instanceof Error ? e.message : e);
    return "failed";
  }
}
