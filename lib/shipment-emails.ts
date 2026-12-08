// Transactional shipment / uncollected-parcel emails (Resend). Plain, personal,
// premium - designed to land in the inbox, not read as marketing. No caps for
// emphasis, no exclamation, no "buy". One CTA (own /track page), one logo.
import { emailHead, emailHeaderRow, emailOrderRefRow, goldButton } from "@/lib/email-layout";

export interface ShipmentItem {
  name: string;
  qty: number;
  price: number;      // unit price
  currency: string;
  gift?: boolean;     // free gift line (stored at price 0) - shown as "Подарък"
}

export interface ShipmentEmailData {
  firstName: string;  // customer first name (or "клиент")
  ref: string;        // order_ref
  items: ShipmentItem[];
  total: string;      // formatted order total, e.g. "65.00"
  shipping?: string;  // formatted delivery of the order ("5.00"); unset / "" on old orders without one = no delivery row
  discount?: string;  // 1+1 / set / promo / card discounts ("104.00"): the lines minus the goods; unset / "" = no row (audit 08.12.2026)
  currency: string;
  tracking: string;   // AWB
  trackUrl: string;   // own branded /track/{awb} page
  officeName?: string; // Econt storageOfficeName - WHICH office holds the parcel (reminders)
  paid?: boolean;     // paid by card in advance: nothing is collected on delivery
  atOffice?: boolean; // Email 1 only: the parcel already waits at the Econt office (officeName then = "name, address")
  partNote?: string;  // a MIXED order (two parcels, lib/shipment-split.ts): "Това е пратка 1 от 2 ..."; the total is then this parcel's
}

/** The line of a two-parcel order (01.12.2026): which parcel this e-mail is about. */
export function partNoteOf(n: 1 | 2): string {
  return `Поръчката Ви пристига в 2 отделни пратки. Това е пратка ${n} от 2, със свой номер за проследяване; другата пристига отделно.`;
}
// Cash on delivery (owner 01.12.2026, audit 08.12.2026): Econt collects the GOODS only; the delivery the customer pays to Econt himself.
const goodsOf = (d: ShipmentEmailData) => (Math.max(0, Number(d.total) - Number(d.shipping || 0))).toFixed(2);
const partNoteHtml = (d: ShipmentEmailData) => (d.partNote ? `<p style="margin:-12px 0 24px;color:#7a5c1e;font-size:14px;line-height:1.7">${d.partNote}</p>` : "");

export const shipmentSubjects = {
  shipped: (ref: string) => `Поръчка ${ref} е изпратена – Lorenzo Ricci`,
  reminder: (ref: string) => `Поръчка ${ref} – пратката Ви очаква в офис на Еконт`,
};

// All emails point to our own branded page, never econt.com.
export function trackPageUrl(awb: string): string {
  return `https://lorenzo-ricci.com/track/${encodeURIComponent(String(awb).replace(/\s+/g, ""))}`;
}

const NAVY = "#0a0e1f";

function shell(d: ShipmentEmailData, preheader: string, bodyHtml: string): string {
  return `<!DOCTYPE html>
<html lang="bg">${emailHead("Lorenzo Ricci")}
<body style="margin:0;padding:0;background:#f5f0e8;font-family:Arial,Helvetica,sans-serif">
<span style="display:none;max-height:0;overflow:hidden;opacity:0">${preheader}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f0e8;padding:40px 16px">
  <tr><td align="center">
    <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="background:#fff;max-width:560px;width:100%">
      ${emailHeaderRow(560)}
      <tr><td style="padding:0;line-height:0;font-size:0"><div style="height:2px;background:linear-gradient(to right,#b8944a,#d4af6a,#e8c878,#d4af6a,#b8944a)"></div></td></tr>
      ${emailOrderRefRow(d.ref, "Номер на поръчката")}
      <tr><td style="padding:32px 40px 8px">${bodyHtml}</td></tr>
      <tr><td style="padding:24px 40px 40px;text-align:center">
        <div style="border-top:1px solid #e8dfc8;padding-top:24px">
          <p style="margin:0 0 6px;font-family:Georgia,serif;font-size:13px;color:${NAVY};letter-spacing:.08em">LORENZO RICCI</p>
          <p style="margin:0 0 12px;font-size:11px;color:#aaa;line-height:1.8">info@lorenzo-ricci.com &nbsp;·&nbsp; <a href="https://lorenzo-ricci.com" style="color:#aaa;text-decoration:none">lorenzo-ricci.com</a> &nbsp;·&nbsp; <a href="https://www.lorenzo-ricci.com" style="color:#aaa;text-decoration:underline">Общи условия</a></p>
          <p style="margin:0;font-size:10px;color:#c8c2ba;line-height:1.7">Получавате това писмо във връзка с Вашата поръчка ${d.ref} в Lorenzo Ricci.</p>
        </div>
      </td></tr>
    </table>
  </td></tr>
</table>
</body></html>`;
}

const LABEL = (t: string) => `<p style="margin:0 0 14px;font-size:11px;letter-spacing:.22em;text-transform:uppercase;color:#888">${t}</p>`;
const DIV = `<div style="border-top:1px solid #e8dfc8;margin:26px 0"></div>`;

function trackButton(d: ShipmentEmailData): string {
  return goldButton(d.trackUrl, "Проследете пратката", { align: "left", margin: "22px 0 4px" });
}

// Small "Поръчка / Тракинг / Сума" line block, shared by the reminders.
function refBlock(d: ShipmentEmailData, withTracking: boolean): string {
  return `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;color:#444">
    <tr><td style="padding:5px 0;width:150px;color:#888">Поръчка</td><td style="padding:5px 0;color:#1a1a1a">${d.ref}</td></tr>
    ${withTracking ? `<tr><td style="padding:5px 0;color:#888">Тракинг номер</td><td style="padding:5px 0;color:#1a1a1a;font-family:Georgia,serif">${d.tracking}</td></tr>` : ""}
    ${d.paid
      ? `<tr><td style="padding:5px 0;color:#888">Плащане</td><td style="padding:5px 0;color:#1a1a1a">Платено с карта - при получаване не се плаща нищо</td></tr>`
      : `<tr><td style="padding:5px 0;color:#888">Сума при получаване</td><td style="padding:5px 0;color:#1a1a1a">${d.currency}${goodsOf(d)} (наложен платеж)${d.shipping ? " + доставката, която се плаща на Еконт" : ""}</td></tr>`}
  </table>`;
}

// ── EMAIL 1 - shipped (trigger: Econt accepted, sendTime != null) ────────────
export function buildShippedEmail(d: ShipmentEmailData): string {
  const itemRows = d.items
    .map(
      (i) => `<tr>
        <td style="padding:12px 0;border-bottom:1px solid #e8dfc8;font-family:Georgia,serif;color:#1a1a1a;font-size:14px">${i.name}</td>
        <td style="padding:12px 0;border-bottom:1px solid #e8dfc8;text-align:center;color:#555;font-size:14px">×${i.qty}</td>
        <td style="padding:12px 0;border-bottom:1px solid #e8dfc8;text-align:right;font-family:Georgia,serif;color:#1a1a1a;font-size:14px">${i.gift ? "Подарък" : `${i.currency}${i.price.toFixed(2)}`}</td>
      </tr>`,
    )
    .join("") + (d.discount
      ? `<tr>
        <td colspan="2" style="padding:12px 0;border-bottom:1px solid #e8dfc8;font-size:14px;color:#047857">Отстъпки (1+1, комплект, промо код, карта)</td>
        <td style="padding:12px 0;border-bottom:1px solid #e8dfc8;text-align:right;font-family:Georgia,serif;color:#047857;font-size:14px">−${d.currency}${d.discount}</td>
      </tr>`
      : "") + (d.shipping
      ? `<tr>
        <td colspan="2" style="padding:12px 0;border-bottom:1px solid #e8dfc8;font-family:Georgia,serif;color:#1a1a1a;font-size:14px">Доставка с Еконт${d.paid ? "" : " (плаща се на Еконт)"}</td>
        <td style="padding:12px 0;border-bottom:1px solid #e8dfc8;text-align:right;font-family:Georgia,serif;color:#1a1a1a;font-size:14px">${d.currency}${d.shipping}</td>
      </tr>`
      : "");

  // Already at the destination office when we e-mail (next-day delivery): say where it waits, not that it is on its way.
  const office = d.officeName ? ` – ${d.officeName.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}` : "";
  const intro = d.atOffice
    ? `Благодарим Ви за доверието към Lorenzo Ricci. Пратката Ви очаква в офис на Еконт${office}.`
    : "Благодарим Ви за доверието към Lorenzo Ricci. Вашата поръчка е предадена на куриер Еконт и вече пътува към Вас.";
  const preheader = d.atOffice ? "Пратката Ви очаква в офис на Еконт." : "Вашата поръчка е предадена на Еконт и пътува към Вас.";
  return shell(d, preheader, `
  <p style="margin:0 0 6px;font-family:Georgia,serif;font-size:22px;color:${NAVY}">Здравейте, ${d.firstName},</p>
  <p style="margin:0 0 24px;color:#666;font-size:14px;line-height:1.7">${intro}</p>
  ${partNoteHtml(d)}
  ${DIV}${LABEL("Поръчка " + d.ref)}
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
    <tbody>${itemRows}</tbody>
    <tfoot><tr>
      <td colspan="2" style="padding:16px 0 0;vertical-align:bottom">
        <span style="font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#888">${d.paid ? (d.partNote ? "Сума за тази пратка" : "Обща сума") : "Наложен платеж"}</span><br>
        <span style="font-size:10px;color:#aaa">${d.paid ? "платено с карта" : "за стоката"}</span>
      </td>
      <td style="padding:16px 0 0;text-align:right;vertical-align:bottom;white-space:nowrap;font-family:Georgia,serif;font-size:17px;color:${NAVY};font-weight:700">${d.currency}${d.paid ? d.total : goodsOf(d)}</td>
    </tr>${!d.paid && d.shipping ? `<tr><td colspan="3" style="padding:6px 0 0;font-size:12px;color:#666">Доставката плащате на Еконт при получаване.</td></tr>` : ""}</tfoot>
  </table>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;color:#444;margin-top:18px">
    <tr><td style="padding:4px 0;width:150px;color:#888">Тракинг номер</td><td style="padding:4px 0;color:#1a1a1a;font-family:Georgia,serif">${d.tracking}</td></tr>
  </table>
  ${trackButton(d)}
  ${d.atOffice ? "" : `<p style="margin:18px 0 0;color:#666;font-size:14px;line-height:1.7"><strong style="color:#1a1a1a">Доставка за 1–2 работни дни с Еконт</strong>.</p>`}`);
}

// ── EMAIL 2, CASE A - office delivery, waiting at final office ───────────────
export function buildReminderOfficeEmail(d: ShipmentEmailData): string {
  const office = d.officeName ? ` ${d.officeName}` : "";
  return shell(d, "Пратката Ви очаква в офис на Еконт.", `
  <p style="margin:0 0 6px;font-family:Georgia,serif;font-size:22px;color:${NAVY}">Здравейте, ${d.firstName},</p>
  <p style="margin:0 0 16px;color:#666;font-size:14px;line-height:1.7">Вашата пратка от Lorenzo Ricci Ви очаква в офис на Еконт${office}. Съгласно условията на куриера, тя се съхранява до 7 дни от пристигането, след което се изпраща обратно към нас.</p>
  <p style="margin:0 0 24px;color:#666;font-size:14px;line-height:1.7">Ако не успеете да я вземете в оставащите дни, поръчката ще бъде анулирана.</p>
  ${partNoteHtml(d)}${DIV}${refBlock(d, true)}${trackButton(d)}
  <p style="margin:18px 0 0;color:#666;font-size:14px;line-height:1.7">Оставаме на разположение при въпроси на info@lorenzo-ricci.com. Ако вече сте получили пратката, моля не обръщайте внимание на това съобщение.</p>`);
}

// ── EMAIL 2, CASE B - door delivery, failed attempt → parked at office ───────
export function buildReminderDoorEmail(d: ShipmentEmailData): string {
  const office = d.officeName ? ` ${d.officeName}` : "";
  return shell(d, "Пратката Ви вече очаква в офис на Еконт.", `
  <p style="margin:0 0 6px;font-family:Georgia,serif;font-size:22px;color:${NAVY}">Здравейте, ${d.firstName},</p>
  <p style="margin:0 0 16px;color:#666;font-size:14px;line-height:1.7">Опитахме да доставим Вашата пратка от Lorenzo Ricci на посочения адрес, но не успяхме да Ви открием. Пратката вече Ви очаква в офис на Еконт${office} и се съхранява до 7 дни, след което се изпраща обратно към нас.</p>
  <p style="margin:0 0 24px;color:#666;font-size:14px;line-height:1.7">Ако не успеете да я вземете в оставащите дни, поръчката ще бъде анулирана.</p>
  ${partNoteHtml(d)}${DIV}${refBlock(d, true)}${trackButton(d)}
  <p style="margin:18px 0 0;color:#666;font-size:14px;line-height:1.7">Оставаме на разположение при въпроси на info@lorenzo-ricci.com.</p>`);
}
