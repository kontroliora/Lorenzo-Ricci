// npm run test:staff - Коко and Деивид in the owner's panel (lib/staff-scope.ts, lib/staff-paths.ts). Pure rules, no database.
//   ACT: Деивид = only-new-collection orders; Коко = every other order, MIXED included; the two never overlap and miss nothing.
//   SEE (02.12.2026): each one sees every order with a parcel of his, MIXED included, cut to his parcel and his cash on delivery.
//   Pages: only Поръчки + За пращане днес. Carts and "Създай поръчка" follow the same split.
import assert from "node:assert/strict";
import { orderInScope, orderVisible, cartInScope, productAllowed, parcelGroupOf, senderGroupOfStaff, staffGroupOf } from "../lib/staff-scope.ts";
import { staffPathAllowed, STAFF_HOME } from "../lib/staff-paths.ts";
import { STAFF_GROUP_LABEL } from "../lib/staff-scope.ts";
import { pickupInfoOf } from "../lib/partner/pickup.ts";
import { staffViewOfOrder } from "../lib/staff-order-view.ts";
import { orderMatches, phoneCore } from "../lib/order-search.ts";

const watch = { slug: "yachting-black", name: "Yachting Black", quantity: 1, price: 140 };
const jewel = { slug: "bracelet-verdis-gold", name: "Гривна Verdis", quantity: 1, price: 59 };
const jewelGift = { ...jewel, slug: "necklace-lumen-gold", price: 0, gift: true };
const oldJewel = { slug: "diamante-bracelet", name: "Diamante", quantity: 1, price: 89 };   // the OLD line: Коко's
const o = (items, extra = {}) => ({ items, total: 100, source_site: "lorenzo-ricci", ...extra });

let n = 0; const t = (name, fn) => { fn(); n++; console.log("PASS", name); };
const cases = [
  ["jewellery only",           o([jewel]),                  { koko: false, deivid: true }],
  ["jewellery + its gift",     o([jewel, jewelGift]),       { koko: false, deivid: true }],
  ["watch only",               o([watch]),                  { koko: true,  deivid: false }],
  ["old jewellery line",       o([oldJewel]),               { koko: true,  deivid: false }],
  ["MIXED watch + jewellery",  o([watch, jewel]),           { koko: true,  deivid: false }],   // Коко calls it; Деивид ships his parcel
  ["watch + new-coll. gift",   o([watch, jewelGift]),       { koko: true,  deivid: false }],
  ["CHRONOBG",                 o([jewel], { source_site: "chronobg" }), { koko: true, deivid: false }],
  ["manual, no lines",         o([]),                       { koko: true,  deivid: false }],
];
for (const [name, order, want] of cases) {
  t(`order: ${name} -> Коко ${want.koko ? "yes" : "no"}, Деивид ${want.deivid ? "yes" : "no"}`, () => {
    assert.equal(orderInScope("koko", order), want.koko);
    assert.equal(orderInScope("womens_jewelry", order), want.deivid);
    assert.equal(want.koko !== want.deivid, true);   // exactly one of the two: no overlap, nothing lost
  });
}
t("carts follow the same split", () => {
  assert.equal(cartInScope("womens_jewelry", [jewel]), true);
  assert.equal(cartInScope("koko", [jewel]), false);
  assert.equal(cartInScope("koko", [watch, jewel]), true);
  assert.equal(cartInScope("womens_jewelry", [watch, jewel]), false);
  assert.equal(cartInScope("koko", [watch]), true);
});
t("Създай поръчка: Деивид only the new collection, Коко everything", () => {
  assert.equal(productAllowed("womens_jewelry", "bracelet-verdis-gold"), true);
  assert.equal(productAllowed("womens_jewelry", "yachting-black"), false);
  assert.equal(productAllowed("womens_jewelry", "diamante-bracelet"), false);
  assert.equal(productAllowed("koko", "yachting-black"), true);
});
t("groups: parcels and senders", () => {
  assert.equal(parcelGroupOf("koko"), "fulfillment"); assert.equal(parcelGroupOf("womens_jewelry"), "partner");
  assert.equal(senderGroupOfStaff("koko"), "main"); assert.equal(senderGroupOfStaff("womens_jewelry"), "womens_jewelry");
  assert.equal(staffGroupOf(null), "koko"); assert.equal(staffGroupOf("womens_jewelry"), "womens_jewelry"); assert.equal(staffGroupOf("x"), "koko");
  assert.match(STAFF_GROUP_LABEL.womens_jewelry, /Ракитово/);
});
t("pages: only Поръчки + За пращане днес", () => {
  for (const ok of ["/lr-panel-v8m3q/orders", "/lr-panel-v8m3q/orders/", "/lr-panel-v8m3q/za-prashtane"]) assert.equal(staffPathAllowed(ok), true, ok);
  for (const no of ["/lr-panel-v8m3q/inventory", "/lr-panel-v8m3q/revenue", "/lr-panel-v8m3q/roas", "/lr-panel-v8m3q/traffic", "/lr-panel-v8m3q/reviews",
    "/lr-panel-v8m3q/waitlist", "/lr-panel-v8m3q/partner", "/lr-panel-v8m3q/romania", "/lr-panel-v8m3q/orders/confirm-emails", "/lr-panel-v8m3q", "/lr-panel-v8m3q/revenue/audit"])
    assert.equal(staffPathAllowed(no), false, no);
  assert.equal(STAFF_HOME, "/lr-panel-v8m3q/orders");
});
t("Непотърсени: from day 3 at the office, not collected / not returning", () => {
  const now = Date.parse("2026-12-10T12:00:00Z"), day = 86_400_000;
  const at = (d) => ({ delivered: false, returning: false, atFinalOffice: true, arrivedAtFinalOfficeMs: now - (d - 1) * day - 3600_000, officeName: "Еконт София Младост" });
  assert.equal(pickupInfoOf(at(2), now), null);
  assert.equal(pickupInfoOf(at(3), now)?.day, 3);
  assert.equal(pickupInfoOf(at(5), now)?.returnsInDays, 4);
  assert.equal(pickupInfoOf({ ...at(5), delivered: true }, now), null);
  assert.equal(pickupInfoOf({ ...at(5), returning: true }, now), null);
  assert.equal(pickupInfoOf({ ...at(5), atFinalOffice: false }, now), null);
});
// LR-8PVNBJX5 (02.12.2026): Signature for Коко + 2 x Lumen Gold for Деивид, COD; Деивид searched "0888806571" and found nothing.
const mixed = {
  id: 1746, order_ref: "LR-8PVNBJX5", name: "Гергана Дончева", phone: "0888806571", status: "new", payment_method: "cod",
  total: 133, subtotal: 128, shipping_cost: 5, source_site: "lorenzo-ricci", tracking_number: null,
  items: [{ slug: "bracelet-lumen-gold", name: "Гривна Lumen Gold", price: 104, quantity: 2 }, { slug: "bracelet-signature", name: "Гривна Signature", price: 24, quantity: 1 }],
  shipments: [
    { id: 1791, ship_group: "fulfillment", items: [{ slug: "bracelet-signature", name: "Гривна Signature", price: 24, quantity: 1 }], cod_amount: 29, goods_amount: 24, shipping_amount: 5, mixed: true, status: "pending", tracking_number: null, paid: false },
    { id: 1792, ship_group: "partner", items: [{ slug: "bracelet-lumen-gold", name: "Гривна Lumen Gold", price: 104, quantity: 2 }], cod_amount: 104, goods_amount: 104, shipping_amount: 0, mixed: true, status: "pending", tracking_number: null, paid: false },
  ],
};
t("SEE: a mixed order is on BOTH boards; acting on the whole order stays Коко's", () => {
  assert.equal(orderVisible("womens_jewelry", mixed), true);
  assert.equal(orderVisible("koko", mixed), true);
  assert.equal(orderInScope("womens_jewelry", mixed), false);
  assert.equal(orderInScope("koko", mixed), true);
  for (const [name, order, want] of cases) {   // not mixed: seeing = acting, exactly as before
    const both = name.startsWith("MIXED") || name.startsWith("watch + new-coll");   // two parcels (the gift ships from Деивид): seen by both
    assert.equal(orderVisible("koko", order), both || want.koko, name);
    assert.equal(orderVisible("womens_jewelry", order), both || want.deivid, name);
  }
});
t("Деивид sees only his parcel of LR-8PVNBJX5: Lumen, НП €104, read-only", () => {
  const v = staffViewOfOrder("womens_jewelry", mixed);
  assert.deepEqual(v.items.map((i) => i.slug), ["bracelet-lumen-gold"]);
  assert.equal(v.total, 104); assert.equal(v.subtotal, 104); assert.equal(v.shipping_cost, 0);
  assert.deepEqual(v.shipments.map((p) => p.id), [1792]);
  assert.equal(v.staff_part.viewOnly, true); assert.match(v.staff_part.other, /Коко/);
  assert.equal(JSON.stringify(v).includes("bracelet-signature"), false);   // Коко's part never reaches his page
});
t("Коко sees only his parcel of it: Signature, НП €29, and he still acts on the order", () => {
  const v = staffViewOfOrder("koko", mixed);
  assert.deepEqual(v.items.map((i) => i.slug), ["bracelet-signature"]);
  assert.equal(v.total, 29); assert.equal(v.subtotal, 24); assert.equal(v.shipping_cost, 5);
  assert.deepEqual(v.shipments.map((p) => p.id), [1791]);
  assert.equal(v.staff_part.viewOnly, false); assert.match(v.staff_part.other, /Деивид/);
  assert.equal(JSON.stringify(v).includes("bracelet-lumen-gold"), false);
});
t("not mixed: the order is untouched; no parcel rows yet: the split is computed", () => {
  const only = o([jewel], { shipments: undefined });
  assert.equal(staffViewOfOrder("womens_jewelry", only), only);
  const noRows = staffViewOfOrder("womens_jewelry", { ...mixed, shipments: undefined });
  assert.deepEqual(noRows.items.map((i) => i.slug), ["bracelet-lumen-gold"]);
  assert.equal(noRows.total > 0 && noRows.total < 133, true);
});
t("search: phone in any format, name, order ref - on Деивид's view of LR-8PVNBJX5", () => {
  const v = staffViewOfOrder("womens_jewelry", mixed);
  for (const q of ["0888806571", "+359888806571", "359888806571", "00359888806571", "0888 806 571", "+359 888 806 571", "088-880-6571", "888806571", "806571",
    "Гергана", "гергана дончева", "LR-8PVNBJX5", "8pvnbjx5", "lr 8pvnbjx5", "Lumen"])
    assert.equal(orderMatches(v, q), true, q);
  for (const q of ["0888806572", "Signature", "LR-XXXXXXX"]) assert.equal(orderMatches(v, q), false, q);
  assert.equal(phoneCore("+359 888 806 571"), phoneCore("0888806571"));
});
console.log(`\nok: ${n} checks`);
