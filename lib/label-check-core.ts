// Morning label check (owner 04.12.2026, rule 3) - the PURE part: no server, Next or network imports, so the tests run it as is.
// Compares what Econt REALLY has on each label of the last 24 h (getShipmentStatuses: sender, sender office, the courier fee's payer,
// the COD) with the rules, and lists every waybill in our Econt account that the panel did not make. lib/label-check.ts does the I/O.
// "Преглед" / "Тест": Econt gives no way to read them back. A label made by the panel since the gate (TEST_ALL_SINCE) cannot exist
// without them; one typed in by hand or made in Econt's app is listed for a check by hand.

import { OUR_COMPANY, TEST_ALL_SINCE, labelCodOf } from "./econt-shipping-core";
import { customerPaysDelivery } from "./shipment-split";

export type CheckParcel = {
  econt_shipment_number: string; ship_group: "partner" | "fulfillment"; mixed: boolean;
  cod_amount: number | string; shipping_amount: number | string | null;
  econt_label_pdf_url: string | null; econt_label_created_at: string | null; econt_label_account: string | null;
};
export type CheckOrder = { order_ref: string | null; name: string | null; paidOnline: boolean; source_site: string | null };
/** The slice of Econt's getShipmentStatuses answer this check reads. */
export type CheckStatus = {
  senderClient?: { name?: string | null } | null;
  senderOfficeCode?: string | null;
  receiverOfficeCode?: string | null;
  shortDeliveryStatus?: string | null;
  services?: { type?: string | null; paymentSide?: string | null; count?: number | null }[] | null;
};
export type LabelIssue = { awb: string; ref: string | null; name: string | null; problems: string[] };

const eur = (n: number) => `€${n.toFixed(2)}`;

/** What is wrong with ONE label made by the panel. status null = Econt did not answer about it. */
export function checkLabel(p: CheckParcel, o: CheckOrder, st: CheckStatus | null, expectedOffice: string | null, apsOffices: Set<string>): string[] {
  if (o.source_site === "chronobg") return [];
  const out: string[] = [];
  const made = Date.parse(p.econt_label_created_at ?? "");
  if (!p.econt_label_pdf_url) out.push(Number(p.cod_amount) > 0 ? "въведена на ръка (направена в Еконт): провери „Преглед“, „Тест“, SMS и че НП е по банка (CD204258)" : "въведена на ръка (направена в Еконт): провери „Преглед“ и „Тест“");
  else if (!(made >= TEST_ALL_SINCE)) out.push("направена преди задължителните „Преглед“ и „Тест“");
  if (!st) { out.push("Еконт не върна данни за нея: провери я в Еконт"); return out; }
  if (p.econt_label_account !== "partner" && String(st.senderClient?.name ?? "").trim() !== OUR_COMPANY) out.push(`подател „${st.senderClient?.name ?? "—"}“, а трябва „${OUR_COMPANY}“`);
  if (expectedOffice && String(st.senderOfficeCode ?? "") !== expectedOffice) out.push(`офис на подателя ${st.senderOfficeCode ?? "—"}, а трябва ${expectedOffice}`);
  if (!o.paidOnline && st.receiverOfficeCode && apsOffices.has(String(st.receiverOfficeCode))) out.push(`до Еконтомат (${st.receiverOfficeCode}): там няма „Преглед“ и „Тест“`);
  // a refused / returning parcel: Econt puts its COD to 0 and moves the fees: its money is not checked
  if (/връща|върната|отказ/i.test(String(st.shortDeliveryStatus ?? ""))) return out;
  // (after the returning check: Econt rewrites a returning parcel's fees and its SMS line goes)
  // SMS от Еконт до клиента (owner 07.12 + 11.12.2026): Econt lists it among the label's services as SMS_NOTIFICATION
  if (st.services?.length && !st.services.some((x) => /^SMS/i.test(String(x.type ?? "")))) out.push("Еконт няма SMS до клиента на тази товарителница");
  const svc = st.services ?? [];
  const cdSvc = svc.find((x) => String(x.type).toUpperCase() === "CD");
  const cod = Math.round((Number(cdSvc?.count ?? 0) || 0) * 100) / 100;
  const want = o.paidOnline ? 0 : labelCodOf(p);
  if (Math.round(cod * 100) !== Math.round(want * 100)) out.push(`наложен платеж ${eur(cod)}, а трябва ${eur(want)}${want > 0 ? " (стоката)" : ""}`);
  const courier = svc.find((x) => String(x.type).toUpperCase() === "C");
  const side = String(courier?.paymentSide ?? "").toLowerCase();
  const receiverShould = !o.paidOnline && want > 0 && customerPaysDelivery(p);
  if (side && (side === "receiver") !== receiverShould) out.push(`доставката я плаща ${side === "receiver" ? "клиентът" : "фирмата"}, а трябва ${receiverShould ? "клиентът" : "фирмата"}`);
  return out;
}

/** The e-mail to the owner (internal, Bulgarian). null = nothing wrong: no e-mail. */
export function labelCheckEmail(issues: LabelIssue[], outside: { awb: string; cod: number; phone: string }[], checked: number): { subject: string; html: string } | null {
  if (!issues.length && !outside.length) return null;
  const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const rows = issues.map((i) => `<tr><td style="padding:6px 8px;border-bottom:1px solid #eee"><b>${esc(i.awb)}</b><br>${esc(i.ref ?? "—")} · ${esc(i.name ?? "—")}</td><td style="padding:6px 8px;border-bottom:1px solid #eee;color:#8a1c1c">${i.problems.map(esc).join("<br>")}</td></tr>`).join("");
  const out = outside.map((w) => `<tr><td style="padding:6px 8px;border-bottom:1px solid #eee"><b>${esc(w.awb)}</b></td><td style="padding:6px 8px;border-bottom:1px solid #eee">тел. ${esc(w.phone || "—")} · НП ${eur(w.cod)} · направена в Еконт, не от панела: провери „Преглед“, „Тест“, платеца и сумата</td></tr>`).join("");
  const n = issues.length + outside.length;
  return {
    subject: `⚠ Товарителници: ${n} за проверка (последните 24 ч)`,
    html: `<div style="font-family:Arial,sans-serif;font-size:14px;color:#0a0e1f">
<p>Сутрешна проверка на товарителниците (${checked} от панела за последните 24 ч, сравнени с това, което Еконт е записал).</p>
${rows ? `<h3 style="margin:16px 0 6px">От панела</h3><table style="border-collapse:collapse;width:100%">${rows}</table>` : ""}
${out ? `<h3 style="margin:16px 0 6px">Направени извън панела</h3><table style="border-collapse:collapse;width:100%">${out}</table>` : ""}
<p style="color:#6b6456;font-size:12px">„Преглед“ и „Тест“ Еконт не позволява да се прочетат обратно: товарителница от панела не може да се създаде без тях, затова тук се проверяват само ръчните и направените в Еконт.</p></div>`,
  };
}
