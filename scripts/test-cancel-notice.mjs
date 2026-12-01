// npm run test:cancel - the partner's notice of a CANCELLED order (lib/partner/cancel-notify.ts), pure rules, no database, nothing sent.
//   jewellery -> his · watch only -> not his · mixed -> his, but ONLY his parcel (lines, amount, waybill) · refunded card -> his ·
//   never-paid card -> not his · waybill warning from HIS parcel, never Коко's. --html <file> writes the mixed-order e-mail to look at.
import assert from "node:assert/strict";
import fs from "node:fs";
import { partnerKnewOf, labelWarning, buildCancelEmail, cancelSubject, reasonText } from "../lib/partner/cancel-notify.ts";

const base = {
  id: 1, created_at: "2026-12-01T10:15:00.000Z", name: "Мария Тестова", phone: "0888 123 456", city: "София", post_code: "1000",
  address: "Еконт офис София - Младост 1", courier: "office", ship_country: "BG", payment_method: "cod", payment_status: "unpaid",
  status: "cancelled", shipping_cost: 5, cancel_category: "refused", cancel_reason: "писа по имейл, че не я иска",
};
const watch = { slug: "yachting-black", name: "Yachting Black", sku: "LR-YB", quantity: 1, price: 140 };
const jewel = { slug: "bracelet-verdis-gold", name: "Гривна Verdis", sku: "", quantity: 1, price: 59 };
const order = (ref, items, extra = {}) => ({ ...base, order_ref: ref, items, total: items.reduce((s, i) => s + i.price * i.quantity, 0) + 5, ...extra });

let n = 0; const t = (name, fn) => { fn(); n++; console.log("PASS", name); };
const J = order("LR-TESTJ1", [jewel]), W = order("LR-TESTW1", [watch]), M = order("LR-TESTM1", [watch, jewel]);

t("jewellery order -> his", () => assert.equal(partnerKnewOf(J), true));
t("watch-only order -> not his", () => assert.equal(partnerKnewOf(W), false));
t("mixed order -> his", () => assert.equal(partnerKnewOf(M), true));
t("refunded card order -> his", () => assert.equal(partnerKnewOf({ ...J, payment_method: "card", payment_status: "refunded" }), true));
t("never-paid card order -> not his", () => assert.equal(partnerKnewOf({ ...J, payment_method: "card", payment_status: "expired" }), false));
t("order from before the collection -> not his", () => assert.equal(partnerKnewOf({ ...J, created_at: "2026-10-01T00:00:00Z" }), false));

// waybills: a mixed order whose ORDER-level number is Коко's parcel; HIS parcel has its own
const kokoAwb = { econt_shipment_number: "1050000001", econt_label_status: "created", tracking_number: "1050000001" };
t("no label anywhere -> no warning", () => assert.equal(labelWarning(J, null), null));
t("no parcel rows: the order's live label -> danger", () => assert.equal(labelWarning({ ...J, econt_shipment_number: "1051", econt_label_status: "created" }, null)?.level, "danger"));
t("his parcel without a label -> no warning, even if Коко's has one", () =>
  assert.equal(labelWarning({ ...M, ...kokoAwb }, { status: "cancelled", econt_label_status: "none" }), null));
t("his parcel label alive -> danger with HIS number", () => {
  const w = labelWarning({ ...M, ...kokoAwb }, { status: "cancelled", econt_shipment_number: "1052222222", econt_label_status: "created" });
  assert.equal(w?.level, "danger"); assert.match(w.text, /1052222222/); assert.doesNotMatch(w.text, /1050000001/);
});
t("his label annulled in Econt -> info", () => assert.equal(labelWarning(M, { status: "cancelled", econt_shipment_number: "1052", econt_label_status: "cancelled" })?.level, "info"));
t("his parcel already shipped -> danger", () => assert.equal(labelWarning(M, { status: "shipped", tracking_number: "1053" })?.level, "danger"));

t("subjects", () => {
  assert.equal(cancelSubject("LR-TESTJ1"), "❌ ОТКАЗАНА поръчка #LR-TESTJ1, НЕ изпращай пратката");
  assert.equal(cancelSubject("LR-TESTM1", true), "❌ ОТКАЗАНА пратка от поръчка #LR-TESTM1, НЕ изпращай пратката");
});
t("reason text", () => assert.equal(reasonText(J), "Клиентът отказа · писа по имейл, че не я иска"));

const html = buildCancelEmail({ ...M, ...kokoAwb }, "Давид", new Date("2026-12-02T12:05:00Z"), reasonText(M), { status: "cancelled", econt_shipment_number: "1052222222", econt_label_status: "created" });
t("mixed e-mail: only his lines and his amount", () => {
  assert.match(html, /Verdis/); assert.doesNotMatch(html, /Yachting/);
  assert.match(html, /€59\.00/); assert.doesNotMatch(html, /€204\.00/);   // his part, not the order total (140 + 59 + 5)
  assert.match(html, /тук е само твоята пратка/);
  assert.match(html, /1052222222/); assert.doesNotMatch(html, /1050000001/);
});
t("e-mail: who, when (Sofia), reason, link", () => {
  assert.match(html, /Давид/); assert.match(html, /02\.12\.2026 г\., 14:05/); assert.match(html, /писа по имейл/); assert.match(html, /\/partner\?order=LR-TESTM1/);
});
const parcelHtml = buildCancelEmail({ ...M, status: "confirmed" }, "Давид", new Date(), "", { status: "cancelled" }, true);
t("his parcel alone cancelled -> says so, Коко's part goes on", () => { assert.match(parcelHtml, /ТВОЯТА ПРАТКА Е ОТКАЗАНА/); assert.match(parcelHtml, /Другата част \(Коко\) продължава/); });

const i = process.argv.indexOf("--html");
if (i > 0 && process.argv[i + 1]) fs.writeFileSync(process.argv[i + 1], html);
console.log(`\nok: ${n} checks`);
