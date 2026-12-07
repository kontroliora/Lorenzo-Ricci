// npm run test:payer - who pays Econt on a Lorenzo Ricci label (owner, 02.12.2026). Pure: no Econt, no database.
//  COD: label COD = goods only (parcel amount - its delivery fee), paymentReceiverMethod "cash" (the receiver pays delivery + COD fee).
//  Card: COD 0, no payer field (Econt's default = the sender). CHRONOBG: unchanged (full amount, no payer field).
import assert from "node:assert";
import { buildLabel, codMismatch, labelCodOf, payerProblem } from "../lib/econt-shipping-core.ts";
import { splitOrder, receiverGroupOf, withReceiver, customerPaysDelivery } from "../lib/shipment-split.ts";
import { mixedInfo } from "../lib/mixed-view.ts";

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
ok(!b.l.services?.cdAmount && b.l.services?.smsNotification === true && !b.l.paymentReceiverMethod && !b.l.paymentSenderMethod, "card: COD 0, no payer field (the sender pays)");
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

// ── MIXED orders (owner, 02.12.2026): the customer pays the delivery once, on the MORE expensive parcel; we pay the cheaper one ──
ok(receiverGroupOf({ fulfillment: 4.64, partner: 5.02 }) === "partner", "the more expensive parcel (Деивид) is the receiver's");
ok(receiverGroupOf({ fulfillment: 8.34, partner: 5.02 }) === "fulfillment", "the more expensive parcel (Коко) is the receiver's");
ok(receiverGroupOf({ fulfillment: 5.02, partner: 5.02 }) === "fulfillment", "a tie = Коко's (as splitOrder starts)");
ok(receiverGroupOf({ fulfillment: 5 }) === "fulfillment", "a missing price = Коко's");
const watch = { slug: "yachting-black", name: "Yachting Black", quantity: 1, price: 140, currency: "€" };
const jewel = { slug: "bracelet-verdis-gold", name: "Гривна Verdis", quantity: 1, price: 59, currency: "€" };
const mix = { ...base, id: 4, order_ref: "T-MIX", source_site: "lorenzo-ricci", payment_method: "cod", payment_status: "unpaid", items: [watch, jewel], subtotal: 199, shipping_cost: 5, total: 204 };
const parts0 = splitOrder(mix);
ok(parts0.length === 2 && parts0[0].shipping === 5 && parts0[1].shipping === 0, "split starts with the €5 on Коко's parcel");
const parts = withReceiver(parts0, "partner");
const [pf, pp] = parts;
ok(pf.shipping === 0 && pf.cod === pf.goods && pp.shipping === 5 && pp.cod === pp.goods + 5, "Деивид more expensive: the €5 moves to his parcel");
ok(Math.round((pf.cod + pp.cod) * 100) === 20400, "the parcels still add up to the order total");
ok(labelCodOf({ cod_amount: pf.cod, shipping_amount: pf.shipping }) + labelCodOf({ cod_amount: pp.cod, shipping_amount: pp.shipping }) === 199, "both labels together collect the goods (€199)");
const rowF = { ship_group: "fulfillment", cod_amount: pf.cod, shipping_amount: pf.shipping, mixed: true };
const rowP = { ship_group: "partner", cod_amount: pp.cod, shipping_amount: pp.shipping, mixed: true };
ok(!customerPaysDelivery(rowF) && customerPaysDelivery(rowP), "the stored mark: the parcel carrying the fee is the customer's");
const lab = (row, items) => { const b = buildLabel({ ...mix, items, cod_override: labelCodOf(row), receiver_pays: customerPaysDelivery(row) }, sender, () => "jewelry", "8501"); assert.ok(!("error" in b)); return b.label; };
const lF = lab(rowF, [watch]), lP = lab(rowP, [jewel]);
ok(lF.services?.cdAmount === pf.goods && !lF.paymentReceiverMethod, "cheaper parcel: COD = its goods, no payer field (we pay)");
ok(lP.services?.cdAmount === pp.goods && lP.paymentReceiverMethod === "cash", "more expensive parcel: COD = its goods, the receiver pays");
ok(codMismatch(mix, rowF, lF) === null && codMismatch(mix, rowP, lP) === null, "COD check accepts the moved fee on both parcels");
ok(codMismatch(mix, { ...rowP, shipping_amount: 7, cod_amount: pp.goods + 7 }, lP) !== null, "a fee that is not the order's is refused");
ok(/стока/.test(codMismatch(mix, { ...rowP, cod_amount: pp.cod + 10 }, lP) ?? ""), "goods that differ from the order are refused");
ok(payerProblem({ label: { senderDueAmount: 4.64, receiverDueAmount: 0 } }, "lorenzo-ricci", pf.goods, false) === null, "cheaper COD parcel: we pay -> ok");
ok(/за наша сметка/.test(payerProblem({ label: { senderDueAmount: 0, receiverDueAmount: 4.64 } }, "lorenzo-ricci", pf.goods, false) ?? ""), "cheaper COD parcel: Econt charging the customer -> refused");
ok(/при наложен платеж/.test(payerProblem({ label: { senderDueAmount: 5.02, receiverDueAmount: 0 } }, "lorenzo-ricci", pp.goods, true) ?? ""), "more expensive COD parcel: Econt charging us -> refused");
const cardMix = { ...mix, id: 5, payment_method: "card", payment_status: "paid", stripe_payment_intent: "pi_y" };
ok(withReceiver(splitOrder(cardMix), "partner").every((p, i) => p.cod === 0 && p.shipping === splitOrder(cardMix)[i].shipping), "card: nothing moves, both collect 0");

// the orange block
const prow = (g, p, st = "pending", extra = {}) => ({ ship_group: g, status: st, items: g === "partner" ? [jewel] : [watch], cod_amount: p.cod, shipping_amount: p.shipping, ...extra });
const before = mixedInfo([prow("fulfillment", parts0[0]), prow("partner", parts0[1])], "partner", { card: false, fee: 5 });
ok(before.badge === "СМЕСЕНА · 2 пратки", "badge text");
ok(/^Ти пращаш: Гривна Verdis · НП €\d+\.\d\d · доставка за наша сметка \(засега/.test(before.lines[0]), `before the labels: provisional (${before.lines[0]})`);
ok(before.lines[1] === "Другата пратка: Yachting Black праща Коко от Княжево · за изпращане", `other parcel line (${before.lines[1]})`);
const after = mixedInfo([prow("fulfillment", pf, "shipped", { tracking_number: "1" }), prow("partner", pp, "pending", { econt_label_status: "created" })], "fulfillment", { card: false, fee: 5 });
ok(after.lines[0] === `Ти пращаш: Yachting Black · НП €${pf.goods.toFixed(2)} · доставка за наша сметка`, `after: Коко's (${after.lines[0]})`);
ok(after.lines[1] === "Другата пратка: Гривна Verdis праща Деивид от Ракитово · за изпращане", `after: other (${after.lines[1]})`);
const own = mixedInfo([prow("fulfillment", pf, "shipped", { tracking_number: "1" }), prow("partner", pp, "delivered")], null, { card: false, fee: 5 });
ok(own.lines.length === 2 && /^Коко от Княжево: .*доставка за наша сметка · изпратена$/.test(own.lines[0]) && /^Деивид от Ракитово: .*доставка за клиента · доставена$/.test(own.lines[1]), `owner: one line per parcel (${own.lines.join(" | ")})`);
ok(mixedInfo([prow("fulfillment", parts0[0])], null, { card: false, fee: 5 }) === null, "one parcel: no block");
console.log(`ok: ${n} checks`);
