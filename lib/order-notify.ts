// mail-policy: order_confirmation, card_paid
import { parcelsBlockHtml } from "./parcel-email";
import { Resend } from "resend";
import { buildUserData, eventSourceUrl, mayPostPurchase, sendCapiEvents, type CapiContext } from "@/lib/meta-capi";
import { mayEmail, type MailKind, type MailLang } from "./mail-policy";
import { onePlusOneOfOrder } from "./one-plus-one";
import { watchJewelTotal } from "./watch-jewel";
import { getProductBySlug } from "./products";
import { currentNameBg } from "./email-names";
import { emailHead, emailHeaderRow, emailOrderRefRow, ORDER_REPLY_TO } from "@/lib/email-layout";

// The 1+1 part of the order's discounts (lib/one-plus-one.ts), read back from its own lines: lines - goods after discounts - promo.
const onePlusOneOf = (order: Record<string, unknown>): number => {
  const items = (Array.isArray(order.items) ? order.items : []) as Record<string, unknown>[];
  const paid = items.filter((i) => !i.gift);
  const gross = paid.reduce((s, i) => s + Number(i.price ?? 0) * Number(i.quantity ?? i.qty ?? 1), 0);
  const discount = gross - Number(order.subtotal ?? gross) - Number(order.promoDiscount ?? 0);
  return onePlusOneOfOrder(paid, discount);
};

// Every money row under the products, so the e-mail adds up visibly (owner, 23.11.2026): goods at their prices, then each discount,
// then delivery, then the total. Read back from the saved lines and amounts only (the card-paid e-mail has nothing else):
//   goods (Σ line price × qty) − 1+1 − "Бижу към часовник" − other set discounts − promo = subtotal;  subtotal − card −5% + delivery = total.
type MoneyRow = { label: string; amount: number; tone: "plain" | "discount" };
const r2 = (n: number) => Math.round(n * 100) / 100;
export function moneyRows(order: Record<string, unknown>): MoneyRow[] {
  const items = (Array.isArray(order.items) ? order.items : []) as Record<string, unknown>[];
  const paid = items.filter((i) => !i.gift);
  const qty = (i: Record<string, unknown>) => Math.max(1, Number(i.quantity ?? i.qty ?? 1));
  const gross = r2(paid.reduce((s, i) => s + Number(i.price ?? 0) * qty(i), 0));
  const promo = r2(Number(order.promoDiscount ?? 0) || 0);
  const subtotal = r2(Number(order.subtotal ?? gross));
  const setTotal = r2(Math.max(0, gross - subtotal - promo));
  const opo = r2(Math.min(setTotal, onePlusOneOf(order)));
  // the watch-jewel part, re-derived from the lines (one unit of each eligible piece at €19 while the order holds a watch)
  const wj = r2(Math.min(setTotal - opo, watchJewelTotal(paid.map((i) => {
    const slug = String(i.slug ?? "");
    return { product: { slug, price: Number(i.price ?? 0), category: getProductBySlug(slug)?.category ?? "" }, quantity: qty(i) } as never;
  }))));
  const otherSet = r2(setTotal - opo - wj);
  const card = r2(Number(order.cardDiscount ?? 0) || 0);
  const shipping = (order.shipping ?? {}) as Record<string, unknown>;
  const ship = r2(Number(shipping.cost ?? order.shippingCost ?? 0) || 0);
  const rows: MoneyRow[] = [{ label: "Продукти", amount: gross, tone: "plain" }];
  if (opo > 0) rows.push({ label: "1+1 – вторият брой е подарък", amount: -opo, tone: "discount" });
  if (wj > 0) rows.push({ label: "Отстъпка „Бижу към часовник“", amount: -wj, tone: "discount" });
  if (otherSet > 0.004) rows.push({ label: "Отстъпка за комплект", amount: -otherSet, tone: "discount" });
  if (promo > 0) rows.push({ label: "Промо код", amount: -promo, tone: "discount" });
  if (card > 0) rows.push({ label: "Отстъпка за плащане с карта (-5%)", amount: -card, tone: "discount" });
  // Delivery with Econt (€5 per order since 01.12.2026); an old order without a delivery amount shows no delivery row.
  if (ship > 0) rows.push({ label: "Доставка с Еконт", amount: ship, tone: "plain" });
  return rows;
}
const moneyText = (r: MoneyRow): string =>
  `${r.amount < 0 ? "-" : ""}€${Math.abs(r.amount).toFixed(2)}`;

// Order notifications shared by /api/order (cash on delivery) and the Stripe webhook (card orders, after payment):
// the team e-mail, the customer confirmation e-mail and the Meta Conversions API Purchase. Moved here unchanged from
// app/api/order/route.ts; the only addition is the optional "paid by card" variant of the two e-mails.

// A gift line shows "Подарък" where a price would be (it is stored at 0).
const priceCell = (i: { gift?: boolean; currency?: string; price?: number }): string =>
  i.gift ? "Подарък" : `${i.currency ?? "€"}${Number(i.price ?? 0).toFixed(2)}`;

// Extra lines under the items when the customer's gift changed (swapped / sold out).
const giftNotesHtml = (order: Record<string, unknown>, style: string): string => {
  const notes = Array.isArray(order.giftNotes) ? (order.giftNotes as string[]) : [];
  return notes.length ? `<p style="${style}">${notes.join("<br>")}</p>` : "";
};

// ─────────────────────────────────────────────────────────────
// Admin notification email (HTML)
// ─────────────────────────────────────────────────────────────
export function buildAdminEmail(order: Record<string, unknown>, alertMessage?: string | null, opts: { paidByCard?: boolean } = {}): string {
  const customer = (order.customer ?? {}) as Record<string, unknown>;
  const shipping  = (order.shipping  ?? {}) as Record<string, unknown>;

  // Generic manual-processing alert (e.g. the order failed to save to the DB).
  const alertBlock = alertMessage
    ? `<div style="background:#b91c1c;color:#fff;padding:18px 24px;border-radius:6px;margin-bottom:16px">
        <p style="margin:0;font-size:18px;font-weight:700">⚠️ ВНИМАНИЕ - РЪЧНА ОБРАБОТКА</p>
        <p style="margin:8px 0 0;font-size:13px;opacity:.9">${alertMessage}</p>
      </div>`
    : "";

  // Paid by card (Stripe): the courier collects NOTHING on delivery.
  const paidBlock = opts.paidByCard
    ? `<div style="background:#047857;color:#fff;padding:18px 24px;border-radius:6px;margin-bottom:16px">
        <p style="margin:0;font-size:18px;font-weight:700">💳 ПЛАТЕНА С КАРТА</p>
        <p style="margin:8px 0 0;font-size:13px;opacity:.9">Сумата е платена през Stripe. Куриерът събира 0 - НЕ слагай наложен платеж в товарителницата.</p>
      </div>`
    : "";

  const items = Array.isArray(order.items)
    ? (order.items as Array<{ name?: string; sku?: string; quantity?: number; qty?: number; price?: number; currency?: string; gift?: boolean }>)
        .map((i) => `<tr${i.gift ? ' style="background:#ecfdf5"' : ""}>
          <td style="padding:10px 12px;border-bottom:1px solid #e5e7eb${i.gift ? ";color:#047857;font-weight:600" : ""}">${i.name ?? "-"}</td>
          <td style="padding:10px 12px;border-bottom:1px solid #e5e7eb;font-family:monospace;font-size:12px;color:#555">${i.sku ?? "-"}</td>
          <td style="padding:10px 12px;border-bottom:1px solid #e5e7eb;text-align:center">${i.quantity ?? i.qty ?? 1}</td>
          <td style="padding:10px 12px;border-bottom:1px solid #e5e7eb;text-align:right${i.gift ? ";color:#047857;font-weight:600" : ""}">${priceCell(i)}</td>
        </tr>`)
        .join("")
    : `<tr><td colspan="4" style="padding:10px 12px">-</td></tr>`;

  return `<!DOCTYPE html>
<html lang="bg">
<head><meta charset="UTF-8"><title>Нова поръчка</title></head>
<body style="margin:0;padding:24px;font-family:Arial,sans-serif;background:#f9fafb;color:#111">
  <div style="max-width:640px;margin:0 auto;background:#fff;border-radius:8px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,.08)">
    <div style="background:#0a0e1f;padding:24px 32px;text-align:center">
      <img src="https://lorenzo-ricci.com/email-logo.png" alt="Lorenzo Ricci" width="160" style="max-width:160px;height:auto;display:block;margin:0 auto 10px">
      <p style="margin:0;color:rgba(255,255,255,.5);font-size:11px;letter-spacing:.25em;text-transform:uppercase">Нова поръчка</p>
    </div>
    <div style="padding:32px">
      ${alertBlock}${paidBlock}

      <h3 style="margin:0 0 16px;font-size:16px;text-transform:uppercase;letter-spacing:.08em;color:#374151">Данни на клиента</h3>
      <table style="width:100%;border-collapse:collapse;margin-bottom:28px;font-size:14px">
        <tr style="background:#f3f4f6">
          <td style="padding:10px 12px;font-weight:600;width:160px">Имена</td>
          <td style="padding:10px 12px">${customer.name ?? "-"}</td>
        </tr>
        <tr>
          <td style="padding:10px 12px;font-weight:600">Телефон</td>
          <td style="padding:10px 12px"><a href="tel:${customer.phone}" style="color:#0a0e1f;font-weight:600">${customer.phone ?? "-"}</a></td>
        </tr>
        <tr style="background:#f3f4f6">
          <td style="padding:10px 12px;font-weight:600">Имейл</td>
          <td style="padding:10px 12px">${customer.email ?? "-"}</td>
        </tr>
        <tr>
          <td style="padding:10px 12px;font-weight:600">Град</td>
          <td style="padding:10px 12px">${customer.city ?? "-"}</td>
        </tr>
        <tr style="background:#f3f4f6">
          <td style="padding:10px 12px;font-weight:600">Пощенски код</td>
          <td style="padding:10px 12px">${customer.postCode ?? "-"}</td>
        </tr>
        <tr>
          <td style="padding:10px 12px;font-weight:600">Начин на доставка</td>
          <td style="padding:10px 12px">${String(shipping.method ?? customer.shippingMethod ?? "-")}</td>
        </tr>
        <tr style="background:#f3f4f6">
          <td style="padding:10px 12px;font-weight:600">Офис / Адрес</td>
          <td style="padding:10px 12px">${customer.officeAddress ?? "-"}</td>
        </tr>
        <tr>
          <td style="padding:10px 12px;font-weight:600">Бележка</td>
          <td style="padding:10px 12px">${String(customer.notes || "-")}</td>
        </tr>
      </table>

      <h3 style="margin:0 0 16px;font-size:16px;text-transform:uppercase;letter-spacing:.08em;color:#374151">Продукти</h3>
      <table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:28px">
        <thead>
          <tr style="background:#0a0e1f;color:#fff">
            <th style="padding:10px 12px;text-align:left">Продукт</th>
            <th style="padding:10px 12px;text-align:left">SKU</th>
            <th style="padding:10px 12px;text-align:center">Бр.</th>
            <th style="padding:10px 12px;text-align:right">Цена</th>
          </tr>
        </thead>
        <tbody>${items}</tbody>
        <tfoot>
          ${moneyRows(order).map((r) => `<tr><td colspan="3" style="padding:8px 12px;${r.tone === "plain" ? "" : "color:#047857"}">${r.label}</td><td style="padding:8px 12px;text-align:right;${r.tone === "plain" ? "" : "color:#047857"}">${moneyText(r)}</td></tr>`).join("")}
          <tr style="background:#f3f4f6;font-weight:700">
            <td colspan="3" style="padding:10px 12px">${opts.paidByCard ? "ОБЩО (платено с карта)" : "ОБЩО"}</td>
            <td style="padding:10px 12px;text-align:right">€${Number(order.total ?? 0).toFixed(2)}</td>
          </tr>
        </tfoot>
      </table>

      ${giftNotesHtml(order, "margin:0 0 20px;padding:12px 14px;background:#fffbeb;border:1px solid #fcd34d;border-radius:6px;font-size:13px;color:#92400e")}

      <p style="margin:0;font-size:12px;color:#9ca3af">Получено: ${new Date().toLocaleString("bg-BG", { timeZone: "Europe/Sofia" })}</p>
    </div>
  </div>
</body>
</html>`;
}

// ─────────────────────────────────────────────────────────────
// 3.  Customer confirmation email (luxury HTML)
// ─────────────────────────────────────────────────────────────
export function buildCustomerEmail(order: Record<string, unknown>, opts: { paidByCard?: boolean } = {}): string {
  const customer  = (order.customer ?? {}) as Record<string, unknown>;
  const shipping  = (order.shipping  ?? {}) as Record<string, unknown>;
  const firstName = String(customer.name ?? "").split(" ")[0];

  const items = Array.isArray(order.items)
    ? (order.items as Array<{ slug?: string; name?: string; quantity?: number; price?: number; currency?: string; gift?: boolean }>)
        .map(
          (i) =>
            `<tr>
              <td style="padding:12px 0;border-bottom:1px solid #e8dfc8;font-family:'Georgia',serif;color:${i.gift ? "#047857" : "#1a1a1a"};font-size:14px">${currentNameBg(i.slug, String(i.name ?? "-"))}</td>
              <td style="padding:12px 0;border-bottom:1px solid #e8dfc8;text-align:center;color:#555;font-size:14px">×${i.quantity ?? 1}</td>
              <td style="padding:12px 0;border-bottom:1px solid #e8dfc8;text-align:right;font-family:'Georgia',serif;color:${i.gift ? "#047857" : "#1a1a1a"};font-size:14px">${priceCell(i)}</td>
            </tr>`
        )
        .join("")
    : "";

  return `<!DOCTYPE html>
<html lang="bg">
${emailHead("Вашата поръчка от Lorenzo Ricci")}
<body style="margin:0;padding:0;background:#f5f0e8;font-family:Arial,sans-serif">

  <!-- Wrapper -->
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f5f0e8;padding:40px 16px">
    <tr>
      <td align="center">
        <table width="560" cellpadding="0" cellspacing="0" style="background:#fff;max-width:560px;width:100%">

          <!-- Header -->
          ${emailHeaderRow(560)}
          <tr><td style="padding:0 40px;line-height:0;font-size:0"><div style="border-top:1px solid #e8dfc8"></div></td></tr>
          ${emailOrderRefRow(String(order.orderRef ?? ""), "Номер на поръчката")}

          <!-- Body -->
          <tr>
            <td style="padding:32px 40px 0">
              <p style="margin:0 0 6px;font-family:'Georgia',serif;font-size:22px;color:#0a0e1f">Благодарим Ви, ${firstName}!</p>
              <p style="margin:0 0 28px;color:#666;font-size:14px;line-height:1.6">${opts.paidByCard
                ? "Плащането Ви с карта е получено, благодарим Ви! Подготвяме поръчката за изпращане. Доставка за 1–2 работни дни с Еконт. Не се дължи плащане при доставка."
                : "Получихме Вашата поръчка. Наш представител ще се свърже с Вас по телефона за потвърждение. Доставка за 1–2 работни дни с Еконт."}</p>

              <!-- Divider -->
              <div style="border-top:1px solid #e8dfc8;margin-bottom:28px"></div>

              <!-- Order summary -->
              <p style="margin:0 0 16px;font-size:11px;letter-spacing:.22em;text-transform:uppercase;color:#888">Вашата поръчка</p>
              <table width="100%" cellpadding="0" cellspacing="0">
                <tbody>${items}</tbody>
                <tfoot>
                  ${moneyRows(order).map((r) => `<tr><td colspan="2" style="padding:10px 0 0;font-size:13px;color:#666">${r.label}</td><td style="padding:10px 0 0;text-align:right;font-size:14px;color:${r.tone === "plain" ? "#1a1a1a" : "#047857"}">${moneyText(r)}</td></tr>`).join("")}
                  <tr>
                    <td colspan="2" style="padding:14px 0 0;font-size:12px;letter-spacing:.15em;text-transform:uppercase;color:#888">${opts.paidByCard ? "Платено с карта" : "Сума за плащане при доставка"}</td>
                    <td style="padding:14px 0 0;text-align:right;font-family:'Georgia',serif;font-size:20px;color:#0a0e1f;font-weight:700">€${Number(order.total ?? 0).toFixed(2)}</td>
                  </tr>
                </tfoot>
              </table>
              ${giftNotesHtml(order, "margin:18px 0 0;font-size:13px;line-height:1.6;color:#7a5c1e")}
              ${parcelsBlockHtml({ items: order.items as never, total: Number(order.total ?? 0), shippingCost: Number(shipping.cost ?? 0), paidByCard: !!opts.paidByCard }, "bg", (n) => `€${n.toFixed(2)}`)}

              <!-- Divider -->
              <div style="border-top:1px solid #e8dfc8;margin:28px 0"></div>

              <!-- Delivery info -->
              <p style="margin:0 0 16px;font-size:11px;letter-spacing:.22em;text-transform:uppercase;color:#888">Доставка</p>
              <table width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;color:#444">
                <tr>
                  <td style="padding:4px 0;width:130px;color:#888">Куриер</td>
                  <td style="padding:4px 0">${String(shipping.method ?? customer.shippingMethod ?? "-")}</td>
                </tr>
                <tr>
                  <td style="padding:4px 0;color:#888">Офис / Адрес</td>
                  <td style="padding:4px 0">${String(customer.officeAddress ?? "-")}</td>
                </tr>${opts.paidByCard ? `
                <tr>
                  <td style="padding:4px 0;color:#888">Плащане</td>
                  <td style="padding:4px 0">Платено с карта</td>
                </tr>` : ""}
              </table>

              <!-- Divider -->
              <div style="border-top:1px solid #e8dfc8;margin:28px 0"></div>

              <!-- Guarantees -->
              <table width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td align="center" style="padding:0 8px;font-size:12px;color:#666;line-height:1.5">
                    <p style="margin:0 0 4px;font-size:18px">🛡</p>
                    <strong style="display:block;color:#0a0e1f;font-size:11px;letter-spacing:.1em;text-transform:uppercase">Гаранция</strong>
                    <span style="font-size:12px">Доживотна за бижута · 5 г. търговска за часовници</span>
                  </td>
                  <td align="center" style="padding:0 8px;font-size:12px;color:#666;line-height:1.5">
                    <p style="margin:0 0 4px;font-size:18px">📦</p>
                    <strong style="display:block;color:#0a0e1f;font-size:11px;letter-spacing:.1em;text-transform:uppercase">Доставка</strong>
                    <span style="font-size:12px">1–2 работни дни с Еконт · Преглед преди плащане</span>
                  </td>
                  <td align="center" style="padding:0 8px;font-size:12px;color:#666;line-height:1.5">
                    <p style="margin:0 0 4px;font-size:18px">🔄</p>
                    <strong style="display:block;color:#0a0e1f;font-size:11px;letter-spacing:.1em;text-transform:uppercase">Замяна</strong>
                    <span style="font-size:12px">30 дни лесна замяна</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:32px 40px 40px;text-align:center">
              <div style="border-top:1px solid #e8dfc8;padding-top:28px">
                <p style="margin:0 0 6px;font-family:'Georgia',serif;font-size:13px;color:#0a0e1f;letter-spacing:.08em">LORENZO RICCI</p>
                <p style="margin:0;font-size:11px;color:#aaa;line-height:1.8">
                  info@lorenzo-ricci.com<br>
                  <a href="https://lorenzo-ricci.com" style="color:#aaa;text-decoration:none">lorenzo-ricci.com</a>
                  &nbsp;·&nbsp; <a href="https://www.lorenzo-ricci.com" style="color:#aaa;text-decoration:underline">Общи условия</a>
                </p>
              </div>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

// ─────────────────────────────────────────────────────────────
// 4.  Resend email helpers
// ─────────────────────────────────────────────────────────────
function getResend(): Resend | null {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    console.warn("[Resend] RESEND_API_KEY not set - skipping email");
    return null;
  }
  return new Resend(key);
}

// Order-notification recipients. These three, and only these three.
const ADMIN_RECIPIENTS = ["info@lorenzo-ricci.com", "sodolos3@gmail.com", "pavelserbezov03@gmail.com"];

function adminRecipients(): string[] {
  return ADMIN_RECIPIENTS;
}

// The e-mail for EVERY new order (owner 03.12.2026): not to the owner (sodolos3) any more - info@ and pavelserbezov03 only.
// Every other team e-mail (failed save, card paid, payment problems) still goes to all three.
export const NEW_ORDER_RECIPIENTS = ADMIN_RECIPIENTS.filter((r) => r !== "sodolos3@gmail.com");

export async function sendAdminEmail(subject: string, html: string, to: string[] = adminRecipients()): Promise<void> {
  const resend = getResend();
  if (!resend) return;
  const { error } = await resend.emails.send({
    from:    "Lorenzo Ricci Orders <orders@lorenzo-ricci.com>",
    to,
    subject,
    html,
  });
  if (error) {
    console.error("[Resend] Admin email failed:", error);
    throw new Error(String(error));
  }
  console.log("[Resend] Admin email sent");
}

/**
 * The customer's e-mail. `policy` is the language rule (CLAUDE.md, lib/mail-policy.ts): the kind of mail, the RECIPIENT's language and
 * the language of the template. The templates here are Bulgarian: a Romanian recipient is never mailed one (the call simply does nothing).
 */
/** Customer subjects: the order number is always in them, so a reply arrives as "Re: Поръчка LR-…". */
export const customerSubjects = {
  received: (ref: string) => `Поръчка ${ref} е приета – Lorenzo Ricci`,
  paid: (ref: string) => `Поръчка ${ref} – плащането е получено – Lorenzo Ricci`,
};

export async function sendCustomerEmail(
  to: string, html: string, subject = "Вашата поръчка е получена - Lorenzo Ricci",
  policy: { kind: MailKind; lang: MailLang } = { kind: "order_confirmation", lang: "bg" },
): Promise<void> {
  if (!mayEmail(policy.kind, policy.lang, "bg")) return;
  const resend = getResend();
  if (!resend) return;
  const { error } = await resend.emails.send({
    from:    "Lorenzo Ricci <info@lorenzo-ricci.com>",
    to,
    replyTo: ORDER_REPLY_TO,
    subject,
    html,
  });
  if (error) {
    console.error("[Resend] Customer email failed:", error);
    throw new Error(String(error));
  }
  console.log("[Resend] Customer email sent to:", to);
}

// ─────────────────────────────────────────────────────────────
// 5.  Meta Conversions API (server-side Purchase event)
// ─────────────────────────────────────────────────────────────
export type { CapiContext };

// Browser Purchase and this server Purchase share event_id = order reference, so Meta counts the sale once.
export async function sendCapiPurchase(
  order: Record<string, unknown>,
  orderRef: string,
  total: number,
  ctx: CapiContext = {}
): Promise<void> {
  if (!process.env.META_CAPI_ACCESS_TOKEN) {
    console.warn("[CAPI] META_CAPI_ACCESS_TOKEN not set - skipping");
    return;
  }
  if (!mayPostPurchase()) { console.warn("[CAPI] not a production deployment - Purchase not sent to Meta"); return; }

  const customer = (order.customer ?? {}) as Record<string, unknown>;
  const items    = (order.items    ?? []) as Array<{ sku?: string; quantity?: number }>;

  const nameParts = String(customer.name ?? "").trim().split(/\s+/);
  const userData = buildUserData("bg", ctx, {
    email:     String(customer.email ?? ""),
    phone:     String(customer.phone ?? ""),   // 0888... is normalised to 359888... before hashing
    firstName: nameParts[0] ?? "",
    lastName:  nameParts.slice(1).join(" "),
    city:      String(customer.city ?? ""),
    zip:       String(customer.postCode ?? ""),
  });

  const result = await sendCapiEvents([{
    event_name:       "Purchase",
    event_time:       Math.floor(Date.now() / 1000),
    event_id:         orderRef,            // deduplicates with browser pixel eventID
    event_source_url: eventSourceUrl(ctx.sourceUrl, "/"),
    action_source:    "website",
    user_data:        userData,
    custom_data: {
      value:        total,
      currency:     "EUR",
      content_ids:  items.map((i) => i.sku ?? "").filter(Boolean),
      content_type: "product",
      order_id:     orderRef,
    },
  }]);

  if (!result.ok) throw new Error(`CAPI ${result.status}: ${JSON.stringify(result.body).slice(0, 200)}`);
  console.log("[CAPI] Purchase sent:", JSON.stringify(result.body));
}
