// npm run test:payload - THE label gate (owner 04.12.2026, rule 3). Runs before every build (package.json "prebuild"): if any check
// here fails, nothing is deployed. Pure: no Econt, no database.
// Every combination a Lorenzo Ricci label can have:
//   payment   НП (cash on delivery) / карта / Revolut Pay (through Stripe) / €0 рекламация
//   delivery  офис / адрес
//   content   само бижута (Деивид) / само друго (Коко: часовник) / смесена (2 пратки; the customer pays the delivery of ONE)
// For each: the label as the server builds it must pass validateEcontPayload and carry exactly the right fields; and every wrong
// variant of it (no Преглед, no Тест, wrong payer, wrong COD, wrong sender, wrong office...) must be refused.
import assert from "node:assert";
import { buildLabel, labelCodOf, validateEcontPayload, pregledIgnored, OUR_COMPANY, RECEIVER_PAYS_COD } from "../lib/econt-shipping-core.ts";
import { splitOrder, withReceiver, customerPaysDelivery, customerPaysFor, freeShippingOf } from "../lib/shipment-split.ts";
import { hasCardMoney } from "../lib/payments.ts";

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const OFFICE = { partner: "4640", fulfillment: "1164" };
const AGREEMENT = "CD12345";          // our bank-payout agreement (env ECONT_LR_CD_AGREEMENT)
const CHRONOBG_AGREEMENT = "CD99999"; // CHRONOBG's own: never on ours
const JEWEL = (q = 1) => ({ slug: "necklace-noctis-gold", name: "Колие Noctis Gold", quantity: q, price: 104, currency: "€" });
const WATCH = () => ({ slug: "yachting-black", name: "Yachting Black", quantity: 1, price: 74, currency: "€" });
const CATEGORY = (slug) => (slug.startsWith("yachting") ? "watches" : "jewellery");

const PAY = {
  "НП": { payment_method: "cod", payment_status: "unpaid" },
  "карта": { payment_method: "card", payment_status: "paid", stripe_payment_intent: "pi_card" },
  "Revolut Pay": { payment_method: "card", payment_status: "paid", stripe_payment_intent: "pi_revolut" },
};
const DELIVERY = {
  "офис": { courier: "econt", econt_office_code: "1080", address: "Офис на Еконт: София кв.Витоша (код 1080)", city: "София" },
  "адрес": { courier: "home", city: "Русе", address: "ул. Зайчар 21" },
};
const CONTENT = { "само бижута": [JEWEL()], "само друго": [WATCH()], "смесена": [WATCH(), JEWEL()] };

/** The parcels as the server stores them (order_shipments): splitOrder + the mixed-payer decision (the dearer one = the customer's). */
function parcelsOf(o) {
  const parts = splitOrder(o);
  const receiver = parts.length === 2 ? [...parts].sort((a, b) => b.goods - a.goods)[0].group : null;
  return (receiver ? withReceiver(parts, receiver) : parts).map((p) => ({ ship_group: p.group, items: p.items, cod_amount: p.cod, shipping_amount: p.shipping, mixed: parts.length === 2 }));
}
/** The label of one parcel exactly as lib/econt-shipping.ts builds it (parcelView + sender of the group), and the facts the gate uses. */
function labelOf(o, s) {
  const view = { ...o, items: s.items, cod_override: labelCodOf(s), receiver_pays: customerPaysFor(o, s) };
  const sender = { client: { name: OUR_COMPANY, phones: ["+359883300067"] }, agent: { name: "Лице", phones: ["+359883300067"] }, officeCode: OFFICE[s.ship_group], cdAgreement: AGREEMENT };
  const b = buildLabel(view, sender, CATEGORY, o.courier === "econt" ? o.econt_office_code : null, o.courier === "home" ? { city: { id: 35 }, shape: { street: "ул. Зайчар", num: "21" } } : null);
  assert.ok(!("error" in b), `build: ${JSON.stringify(b)}`);
  const fresh = splitOrder(o).find((p) => p.group === s.ship_group);
  const ctx = { sourceSite: o.source_site, account: "lorenzo-ricci", expectedOffice: OFFICE[s.ship_group], paidOnline: hasCardMoney(o),
    expectedCod: hasCardMoney(o) || !fresh ? 0 : labelCodOf({ cod_amount: fresh.cod, shipping_amount: fresh.shipping }), receiverPays: customerPaysFor(o, s),
    cdAgreement: AGREEMENT, foreignAgreements: [CHRONOBG_AGREEMENT] };
  return { label: b.label, ctx };
}

let combos = 0;
const orderOf = (pay, del, items, extra = {}) => {
  const goods = items.reduce((t, l) => t + l.price * l.quantity, 0);
  return { id: 1, order_ref: "T-1", status: "confirmed", name: "Иван Иванов", phone: "0888111222", email: "i@abv.bg", source_site: "lorenzo-ricci", items, subtotal: goods, shipping_cost: 5, total: goods + 5, ...PAY[pay], ...DELIVERY[del], ...extra };
};

for (const pay of [...Object.keys(PAY), "€0 рекламация"]) for (const del of Object.keys(DELIVERY)) for (const [what, items] of Object.entries(CONTENT)) {
  const o = pay === "€0 рекламация" ? orderOf("НП", del, items, { subtotal: 0, shipping_cost: 0, total: 0 }) : orderOf(pay, del, items);
  const name = `${pay} · ${del} · ${what}`;
  const parcels = parcelsOf(o);
  ok(parcels.length === (what === "смесена" ? 2 : 1), `${name}: ${parcels.length} пратки`);
  let codSum = 0, customerPays = 0;
  for (const s of parcels) {
    const { label, ctx } = labelOf(o, s);
    const tag = `${name} [${s.ship_group === "partner" ? "Деивид" : "Коко"}]`;
    combos++;
    // the gate lets the right label through
    ok(validateEcontPayload(label, ctx).length === 0, `${tag}: gate refused a correct label: ${validateEcontPayload(label, ctx).join("; ")}`);
    // rule 1: Преглед AND Тест on every one
    ok(label.payAfterAccept === true && label.payAfterTest === true, `${tag}: Преглед + Тест`);
    // owner 07.12.2026: SMS от Еконт to the receiver on every one (in services: Econt ignores it at the top level)
    ok(label.services?.smsNotification === true, `${tag}: SMS от Еконт`);
    // sender: the company, the group's own office
    ok(label.senderClient.name === OUR_COMPANY && label.senderOfficeCode === OFFICE[s.ship_group], `${tag}: подател / офис`);
    // rule 2: money and payer
    const cod = Number(label.services?.cdAmount ?? 0);
    codSum += cod;
    if (pay === "НП") {
      ok(cod > 0 && label.services.cdCurrency === "EUR", `${tag}: НП в EUR`);
      ok(label.services.cdPayOptionsTemplate === AGREEMENT, `${tag}: НП по банков път (споразумение ${AGREEMENT})`);
      ok(label.packingListType === "digital" && Array.isArray(label.packingList) && label.packingList.length > 0, `${tag}: опис`);
      ok(Math.round(label.packingList.reduce((t, e) => t + e.price * e.count, 0) * 100) === Math.round(cod * 100), `${tag}: описът = НП`);
      if (label.paymentReceiverMethod === RECEIVER_PAYS_COD) customerPays++;
    } else {
      ok(cod === 0 && !label.services?.cdAmount, `${tag}: без НП`);
      ok(label.paymentReceiverMethod === undefined, `${tag}: доставката е за наша сметка`);
    }
    ok(o.courier === "econt" ? label.receiverOfficeCode === "1080" : !!label.receiverAddress, `${tag}: получател`);
    // every wrong variant is refused
    const refuse = (mut, why) => { const l = structuredClone(label); mut(l); ok(validateEcontPayload(l, ctx).length > 0, `${tag}: gate must refuse ${why}`); };
    refuse((l) => { delete l.services.smsNotification; }, "a label without SMS");
    refuse((l) => delete l.payAfterAccept, "без Преглед");
    refuse((l) => delete l.payAfterTest, "без Тест");
    refuse((l) => { l.senderClient.name = "Друга фирма ЕООД"; }, "чужд подател");
    refuse((l) => { l.senderOfficeCode = s.ship_group === "partner" ? "1164" : "4640"; }, "офиса на другата група");
    refuse((l) => { delete l.receiverOfficeCode; delete l.receiverAddress; }, "без офис/адрес на получателя");
    if (pay === "НП") {
      refuse((l) => { l.services.cdAmount = cod + 5; }, "НП с доставката (€5 отгоре)");
      refuse((l) => { l.services.cdAmount = cod - 1; }, "по-малък НП");
      refuse((l) => { delete l.services; }, "без НП");
      refuse((l) => { l.services.cdCurrency = "BGN"; }, "НП в лева");
      refuse((l) => { if (l.paymentReceiverMethod) delete l.paymentReceiverMethod; else l.paymentReceiverMethod = RECEIVER_PAYS_COD; }, "грешен платец");
      refuse((l) => { delete l.services.cdPayOptionsTemplate; }, "НП без споразумение (в брой)");
      refuse((l) => { delete l.packingList; }, "без опис");
      refuse((l) => { l.packingList[0].price += 1; }, "опис ≠ НП");
      refuse((l) => { l.services.cdPayOptionsTemplate = "CD00001"; }, "чуждо споразумение");
      refuse((l) => { l.services.cdPayOptionsTemplate = CHRONOBG_AGREEMENT; }, "споразумението на CHRONOBG");
      { const bad = validateEcontPayload(label, { ...ctx, cdAgreement: null }); ok(bad.some((x) => /^НП не е по банка — товарителницата е спряна/.test(x)), `${tag}: без зададено споразумение -> отказ`); }
    } else {
      refuse((l) => { l.services = { cdAmount: 10, cdType: "get", cdCurrency: "EUR" }; }, "НП при платена / €0");
      refuse((l) => { l.paymentReceiverMethod = RECEIVER_PAYS_COD; }, "клиентът плаща доставката при платена / €0");
    }
    // Еконтомат: Econt drops Преглед / Тест -> no label when money is collected; card / Revolut: fine (owner 05.12.2026)
    if (hasCardMoney(o)) ok(pregledIgnored({ payAfterAcceptIgnored: "APS" }, label, o.source_site, true) === null, `${tag}: карта до Еконтомат минава`);
    else ok(!!pregledIgnored({ payAfterAcceptIgnored: "APS" }, label, o.source_site, false), `${tag}: Еконтомат се отказва`);
  }
  if (pay === "НП") {
    ok(Math.round(codSum * 100) === Math.round(o.subtotal * 100), `${name}: сборът на НП = стоката (${codSum} / ${o.subtotal})`);
    ok(customerPays === 1, `${name}: клиентът плаща точно една доставка (${customerPays})`);
  }
}

// "Безплатна доставка" on a hand-made order (owner, 05.12.2026): the ONLY COD case where WE pay the delivery. The customer pays the
// goods only (shipping_cost 0, total = goods), the label has no receiver payer, COD = goods; every other COD label: the receiver pays.
const FREE = { is_manual: true, raw_payload: { free_shipping: true } };
for (const del of Object.keys(DELIVERY)) for (const [what, items] of Object.entries(CONTENT)) {
  const goods = items.reduce((t, l) => t + l.price * l.quantity, 0);
  const o = orderOf("НП", del, items, { ...FREE, shipping_cost: 0, total: goods });
  ok(freeShippingOf(o), "безплатна: разпозната");
  let codSum = 0;
  for (const s of parcelsOf(o)) {
    const { label, ctx } = labelOf(o, s);
    const tag = `безплатна доставка / ${del} / ${what} / ${s.ship_group}`;
    ok(validateEcontPayload(label, ctx).length === 0, `${tag}: минава (${validateEcontPayload(label, ctx).join("; ")})`);
    ok(label.paymentReceiverMethod === undefined, `${tag}: доставката е за наша сметка`);
    ok(ctx.receiverPays === false, `${tag}: проверката знае, че плащаме ние`);
    ok(label.payAfterAccept === true && label.payAfterTest === true, `${tag}: Преглед и Тест`);
    codSum += label.services?.cdAmount ?? 0;
    ok(validateEcontPayload({ ...label, paymentReceiverMethod: RECEIVER_PAYS_COD }, ctx).length > 0, `${tag}: за получателя = СТОП`);
  }
  ok(Math.round(codSum * 100) === Math.round(goods * 100), `безплатна / ${del} / ${what}: НП = само стоката (${codSum} / ${goods})`);
}
// the flag counts ONLY on a hand-made Lorenzo Ricci order with exactly { free_shipping: true }
ok(!freeShippingOf({ raw_payload: { free_shipping: true } }), "безплатна: не ръчна = не");
ok(!freeShippingOf({ is_manual: true, source_site: "chronobg", raw_payload: { free_shipping: true } }), "безплатна: CHRONOBG = не");
ok(!freeShippingOf({ is_manual: true, raw_payload: { free_shipping: "true" } }), "безплатна: само true");
ok(!freeShippingOf({ is_manual: true, raw_payload: null }), "безплатна: без отметка = не");
ok(customerPaysFor({ is_manual: true, raw_payload: null }, { mixed: false, shipping_amount: 5 }) === true, "обикновена ръчна: клиентът плаща");
// a normal COD order with €5 delivery: unchanged, the customer pays
{ const o = orderOf("НП", "офис", [JEWEL()]); const [s] = parcelsOf(o); const { label } = labelOf(o, s); ok(label.paymentReceiverMethod === RECEIVER_PAYS_COD, "обикновена НП: за получателя"); }

// CHRONOBG keeps its own rules (no LR checks)
ok(validateEcontPayload({}, { sourceSite: "chronobg", account: "chronobg", expectedOffice: "", paidOnline: false, expectedCod: 0, receiverPays: true, cdAgreement: null }).length === 0, "CHRONOBG: not ours");
// a CHRONOBG label never gets OUR agreement: buildLabel takes the agreement of the sender it is given (its own account)
{ const b = buildLabel({ id: 2, order_ref: "C-1", status: "confirmed", name: "X Y", phone: "0888", source_site: "chronobg", external_order_id: "9", courier: "econt", econt_office_code: "1080", items: [WATCH()], total: 79, payment_method: "cod" }, { client: { name: "CHRONOBG ООД", phones: ["1"] }, officeCode: "1000", cdAgreement: CHRONOBG_AGREEMENT }, CATEGORY, "1080"); ok(b.label.services.cdPayOptionsTemplate === CHRONOBG_AGREEMENT, "CHRONOBG: its own agreement"); }

console.log(`test:payload OK (${combos} етикета в ${n} проверки)`);
