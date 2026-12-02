// npm run test:payer - who pays Econt on a Lorenzo Ricci label (owner, 02.12.2026). Pure: no Econt, no database.
//  COD: label COD = goods only (parcel amount - its delivery fee), paymentReceiverMethod "cash" (the receiver pays delivery + COD fee).
//  Card: COD 0, no payer field (Econt's default = the sender). CHRONOBG: unchanged (full amount, no payer field).
import assert from "node:assert";
import { buildLabel, codMismatch, labelCodOf, payerProblem } from "../lib/econt-shipping-core.ts";
import { splitOrder } from "../lib/shipment-split.ts";

const sender = { client: { name: "Лоренцо Ричи ЕООД", phones: ["+359883300067"] }, agent: { name: "Дейвид Вишев", phones: ["+359883300067"] }, officeCode: "4640" };
const items = [{ slug: "lumen-gold-necklace", name: "Колие Lumen Gold", quantity: 1, price: 52, currency: "€" }, { slug: "lumen-gold-bracelet", name: "Гривна Lumen Gold", quantity: 1, price: 52, currency: "€" }];
const base = { status: "confirmed", name: "Тест Тестов", phone: "0888050785", city: "Равда", address: "Офис на Еконт: Равда (код 8215)", econt_office_code: "8215", courier: "econt", shipping_method: "Доставка чрез Еконт до офис", items, subtotal: 104, shipping_cost: 5, total: 109 };
const label = (o) => {
  const p = splitOrder(o)[0];
  const parcel = { ship_group: p.group, cod_amount: p.cod, shipping_amount: p.shipping, mixed: false };
  const cod = o.source_site === "chronobg" ? p.cod : labelCodOf(parcel);
  const b = buildLabel({ ...o, cod_override: cod }, sender, () => "jewelry", "8215");
  assert.ok(!("error" in b), JSON.stringify(b));
  return { l: b.label, parcel };
};
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };

const cod = { ...base, id: 1, order_ref: "T-COD", source_site: "lorenzo-ricci", payment_method: "cod", payment_status: "unpaid" };
const a = label(cod);
ok(a.l.services?.cdAmount === 104, "COD label collects the goods only (104, not 109)");
ok(a.l.paymentReceiverMethod === "cash", "COD: the receiver pays the delivery");
ok(codMismatch(cod, a.parcel, a.l) === null, "COD check accepts 104");
ok(/трябва €104\.00/.test(codMismatch(cod, a.parcel, { services: { cdAmount: 109, cdCurrency: "EUR" } }) ?? ""), "COD check refuses the old 109");

const card = { ...base, id: 2, order_ref: "T-CARD", source_site: "lorenzo-ricci", payment_method: "card", payment_status: "paid", stripe_payment_intent: "pi_x" };
const b = label(card);
ok(!b.l.services && !b.l.paymentReceiverMethod && !b.l.paymentSenderMethod, "card: COD 0, no payer field (the sender pays)");
ok(codMismatch(card, b.parcel, b.l) === null, "card check accepts 0");

const chr = { ...base, id: 3, order_ref: "C-1", source_site: "chronobg", payment_method: "cod", payment_status: "unpaid" };
const c = label(chr);
ok(c.l.services?.cdAmount === 109 && !c.l.paymentReceiverMethod, "CHRONOBG unchanged: full amount, no payer field");
ok(codMismatch(chr, c.parcel, c.l) === null, "CHRONOBG check unchanged");

ok(payerProblem({ label: { senderDueAmount: 0, receiverDueAmount: 5.02 } }, "lorenzo-ricci", 104) === null, "COD: receiver pays -> ok");
ok(/при наложен платеж/.test(payerProblem({ label: { senderDueAmount: 5.21, receiverDueAmount: 0 } }, "lorenzo-ricci", 104) ?? ""), "COD: Econt charging us -> refused");
ok(payerProblem({ label: { senderDueAmount: 3.55, receiverDueAmount: 0 } }, "lorenzo-ricci", 0) === null, "card: sender pays -> ok");
ok(/платена с карта/.test(payerProblem({ label: { senderDueAmount: 0, receiverDueAmount: 5.1 } }, "lorenzo-ricci", 0) ?? ""), "card: Econt charging the customer -> refused");
ok(payerProblem({ label: { receiverDueAmount: 9 } }, "chronobg", 0) === null, "CHRONOBG: not checked");
console.log(`ok: ${n} checks`);
