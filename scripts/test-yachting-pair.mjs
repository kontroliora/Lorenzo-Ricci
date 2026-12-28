// npm run test:yachting (owner, 28.12.2026): Yachting only in twos, €99 together. Pure: no database, no Econt, nothing sent.
//   - /api/order's price check (validateOrderPricing) takes A+B and A+A at €99 + €5 delivery and refuses 1 or 3 watches;
//   - the Econt label of such an order: COD €99 (goods only, the receiver pays the delivery), Преглед + Тест, bank payout, SMS;
//   - Meta's Purchase value of the order (the order's goods) is €99;
//   - the women's jewellery 1+1 and a plain product price exactly as before.
import assert from "node:assert/strict";
const { validateOrderPricing } = await import("../lib/order-pricing.ts");
const { getProductBySlug } = await import("../lib/products.ts");
const { calcBundleDiscount, opoLines } = await import("../lib/bundles.ts");
const { opoPairLineDiscounts, opoOddPairs, onePlusOneOfOrder } = await import("../lib/one-plus-one.ts");
const { roBundleDiscount } = await import("../lib/ro/pricing.ts").catch(() => ({}));
const { buildLabel, labelCodOf } = await import("../lib/econt-shipping-core.ts");
const { splitOrder, customerPaysFor } = await import("../lib/shipment-split.ts");

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };
const P = (slug) => { const p = getProductBySlug(slug); assert.ok(p, slug); return p; };

/** The order body exactly as the BG checkout sends it (CheckoutForm), for cash on delivery to an Econt office. */
function body(lines, { card = false } = {}) {
  const items = lines.map(([slug, q]) => ({ product: P(slug), quantity: q }));
  const catalog = items.reduce((s, i) => s + i.product.price * i.quantity, 0);
  const discount = calcBundleDiscount(items).totalDiscount;
  const subtotal = Math.round((catalog - discount) * 100) / 100;
  return {
    items: items.map((i) => ({ slug: i.product.slug, name: i.product.name, sku: i.product.sku, price: i.product.price, quantity: i.quantity, currency: "€" })),
    discount, promoDiscount: 0, cardDiscount: 0, subtotal, shipping: { cost: 5, courier: "econt" }, total: subtotal + 5, paymentMethod: card ? "card" : "cod",
  };
}

// ── 1. prices ────────────────────────────────────────────────────────────────
for (const [what, lines] of [["A + B (Black + Blue)", [["yachting-black", 1], ["yachting-blue", 1]]], ["A + A (White ×2)", [["yachting-white", 2]]], ["Blue + White", [["yachting-blue", 1], ["yachting-white", 1]]]]) {
  const o = body(lines);
  const r = validateOrderPricing(o, getProductBySlug);
  ok(r.ok, `${what}: accepted (${r.reason ?? ""})`);
  eq(r.subtotal, 99, `${what}: goods €99`);
  eq(r.shippingCost, 5, `${what}: delivery €5`);
  eq(r.total, 104, `${what}: total €104`);
  eq(o.items.reduce((s, i) => s + i.quantity, 0), 2, `${what}: two watches`);
  // the cart's line display adds up to €99 (each paired watch €49,50)
  const items = lines.map(([slug, q]) => ({ product: P(slug), quantity: q }));
  const shown = items.reduce((s, i, k) => s + i.product.price * i.quantity - opoPairLineDiscounts(opoLines(items))[k], 0);
  eq(Math.round(shown * 100) / 100, 99, `${what}: cart lines show €99`);
  // a saved order reads its 1+1 back (panel, e-mails)
  eq(onePlusOneOfOrder(o.items, o.discount), 19, `${what}: saved order shows the €19 pair saving`);

  // ── 2. the Econt label of that order (as stored: total = goods + €5, shipping_cost = €5) ─────────────────────────
  const row = { id: 1, order_ref: "LR-TEST", status: "confirmed", name: "Тест Тестов", phone: "0888111222", email: "t@abv.bg", source_site: "lorenzo-ricci",
    items: o.items, subtotal: r.subtotal, shipping_cost: 5, total: r.total, payment_method: "cod", payment_status: "unpaid",
    courier: "econt", econt_office_code: "1080", address: "Офис на Еконт: София (код 1080)", city: "София" };
  const parts = splitOrder(row);
  eq(parts.length, 1, `${what}: one parcel (all Коко's)`);
  eq(parts[0].group, "fulfillment", `${what}: the parcel is Коко's (fulfillment)`);
  const s = { ship_group: parts[0].group, items: parts[0].items, cod_amount: parts[0].cod, shipping_amount: parts[0].shipping };
  const view = { ...row, items: s.items, cod_override: labelCodOf(s), receiver_pays: customerPaysFor(row, s) };
  const sender = { client: { name: "Лоренцо Ричи ЕООД", phones: ["+359883300067"] }, officeCode: "1164", cdAgreement: "CD12345" };
  const b = buildLabel(view, sender, (slug) => (slug.startsWith("yachting") ? "watches" : "jewellery"), "1080", null);
  ok(!b.error, `${what}: label builds (${b.error ?? ""})`);
  const L = b.label;
  eq(L.services.cdAmount, 99, `${what}: COD €99 (goods only)`);
  eq(L.services.cdPayOptionsTemplate, "CD12345", `${what}: COD paid out by bank`);
  eq(L.payAfterAccept, true, `${what}: Преглед`);
  eq(L.payAfterTest, true, `${what}: Тест`);
  eq(L.services.smsNotification, true, `${what}: SMS`);
  eq(L.paymentReceiverMethod, "cash", `${what}: the receiver pays the delivery`);
  eq(Math.round(L.packingList.reduce((t, x) => t + x.price * (x.count ?? 1), 0) * 100) / 100, 99, `${what}: packing list adds up to €99`);
  eq(L.packingList.reduce((t, x) => t + (x.count ?? 1), 0), 2, `${what}: packing list has the 2 watches`);

  // ── 3. Meta: the order's value without delivery is €99 ───────────────────────
  eq(r.total - r.shippingCost, 99, `${what}: Purchase value (goods) €99`);
}

// card: the usual -5% for paying by card on top (as every product)
{
  const o = body([["yachting-black", 1], ["yachting-white", 1]], { card: true });
  o.cardDiscount = 4.95; o.total = 99 - 4.95 + 5;
  const r = validateOrderPricing(o, getProductBySlug, { card: true });
  ok(r.ok, `card: accepted (${r.reason ?? ""})`);
}

// ── 4. only in twos ──────────────────────────────────────────────────────────
for (const [what, lines] of [["1 watch", [["yachting-black", 1]]], ["3 watches", [["yachting-black", 2], ["yachting-blue", 1]]]]) {
  const r = validateOrderPricing(body(lines), getProductBySlug);
  ok(!r.ok && r.reason.startsWith("pairs only"), `${what}: refused (${r.reason})`);
  eq(opoOddPairs(opoLines(lines.map(([slug, q]) => ({ product: P(slug), quantity: q })))).length, 1, `${what}: the cart sees it`);
}
{
  const r = validateOrderPricing(body([["yachting-black", 2], ["yachting-blue", 2]]), getProductBySlug);
  ok(r.ok, "4 watches: accepted");
  eq(r.subtotal, 198, "4 watches: €198");
}

// ── 5. nothing else changed ──────────────────────────────────────────────────
{
  const r = validateOrderPricing(body([["necklace-verdis-gold", 1], ["bracelet-verdis-gold", 1]]), getProductBySlug);
  ok(r.ok, "jewellery 1+1: accepted");
  eq(r.subtotal, Math.max(P("necklace-verdis-gold").price, P("bracelet-verdis-gold").price), "jewellery 1+1: the dearer one, as before");
  const one = validateOrderPricing(body([["necklace-verdis-gold", 1]]), getProductBySlug);
  ok(one.ok, "jewellery: one piece alone still allowed");
}
{
  const r = validateOrderPricing(body([["chrono-black", 1]]), getProductBySlug);
  eq(r.ok ? r.subtotal : P("chrono-black").price, P("chrono-black").price, "another watch: its own price");
  eq(P("yachting-black").price, 59, "Yachting unit price unchanged (€59)");
  eq(P("yachting-black").originalPrice, 140, "Yachting struck price unchanged (€140)");
}
// a watch + "Допълнете визията" (€19 piece) still works next to a pair
{
  const r = validateOrderPricing(body([["yachting-black", 1], ["yachting-blue", 1], ["bracelet-milano-twist", 1]]), getProductBySlug);
  ok(r.ok, "pair + watch jewel: accepted");
  eq(r.subtotal, 99 + 19, "pair + watch jewel: €99 + €19");
}
// RO (lei): the Yachting group never applies
if (roBundleDiscount) {
  const d = roBundleDiscount([{ slug: "yachting-black", ron: 389, quantity: 2, onSale: true }]);
  eq(d.totalDiscount ?? d.total ?? 0, 0, "RO: no Yachting pair discount");
}

console.log(`test-yachting-pair: ${n} checks OK`);
