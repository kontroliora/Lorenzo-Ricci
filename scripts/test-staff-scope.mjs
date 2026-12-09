// npm run test:staff - Коко and Деивид in the owner's panel (lib/staff-scope.ts, lib/staff-paths.ts). Pure rules, no database.
//   ACT: Деивид = every order with a new-collection line, MIXED included (he calls it); Коко = every other order; never overlap, miss nothing.
//   SEE (02.12.2026): each one sees every order with a parcel of his. Mixed: Деивид the whole order, Коко only his parcel, read-only.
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
  ["MIXED watch + jewellery",  o([watch, jewel]),           { koko: false, deivid: true }],    // Деивид calls it; each ships his parcel
  ["watch + new-coll. gift",   o([watch, jewelGift]),       { koko: false, deivid: true }],    // two parcels = mixed (none sold since 15.11)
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
t("SEE: a mixed order is on BOTH boards; acting on the whole order is Деивид's", () => {
  assert.equal(orderVisible("womens_jewelry", mixed), true);
  assert.equal(orderVisible("koko", mixed), true);
  assert.equal(orderInScope("womens_jewelry", mixed), true);
  assert.equal(orderInScope("koko", mixed), false);
  for (const [name, order, want] of cases) {   // not mixed: seeing = acting, exactly as before
    const both = name.startsWith("MIXED") || name.startsWith("watch + new-coll");   // two parcels (the gift ships from Деивид): seen by both
    assert.equal(orderVisible("koko", order), both || want.koko, name);
    assert.equal(orderVisible("womens_jewelry", order), both || want.deivid, name);
  }
});
t("Деивид (he calls) sees ALL of LR-8PVNBJX5: both parts with their amounts; parcel buttons only on his", () => {
  const v = staffViewOfOrder("womens_jewelry", mixed);
  assert.deepEqual(v.items.map((i) => i.slug), ["bracelet-lumen-gold", "bracelet-signature"]);
  assert.equal(v.total, 133);
  assert.deepEqual(v.shipments.map((p) => p.id), [1792]);
  assert.equal(v.staff_part.viewOnly, false);
  assert.deepEqual(v.staff_part.parts.map((p) => [p.who, p.mine, p.amount]), [["Деивид", true, 104], ["Коко", false, 29]]);
  assert.match(v.staff_part.parts[1].items, /Signature × 1/);
});
t("Коко sees only his parcel of it, read-only (Деивид звъни): Signature, НП €29", () => {
  const v = staffViewOfOrder("koko", mixed);
  assert.deepEqual(v.items.map((i) => i.slug), ["bracelet-signature"]);
  assert.equal(v.total, 29); assert.equal(v.subtotal, 24); assert.equal(v.shipping_cost, 5);
  assert.deepEqual(v.shipments.map((p) => p.id), [1791]);
  assert.equal(v.staff_part.viewOnly, true); assert.equal(v.staff_part.other, "Деивид");
  assert.equal(JSON.stringify(v).includes("bracelet-lumen-gold"), false);   // Деивид's part never reaches Коко's page
});
t("not mixed: the order is untouched; no parcel rows yet: the split is computed", () => {
  const only = o([jewel], { shipments: undefined });
  assert.equal(staffViewOfOrder("womens_jewelry", only), only);
  const noRows = staffViewOfOrder("koko", { ...mixed, shipments: undefined });
  assert.deepEqual(noRows.items.map((i) => i.slug), ["bracelet-signature"]);
  assert.equal(noRows.total > 0 && noRows.total < 133, true);
});
t("search: phone in any format, name, order ref - on Коко's (cut) view of LR-8PVNBJX5", () => {
  const v = staffViewOfOrder("koko", mixed);
  for (const q of ["0888806571", "+359888806571", "359888806571", "00359888806571", "0888 806 571", "+359 888 806 571", "088-880-6571", "888806571", "806571",
    "Гергана", "гергана дончева", "LR-8PVNBJX5", "8pvnbjx5", "lr 8pvnbjx5", "Signature"])
    assert.equal(orderMatches(v, q), true, q);
  for (const q of ["0888806572", "Lumen", "LR-XXXXXXX"]) assert.equal(orderMatches(v, q), false, q);
  assert.equal(phoneCore("+359 888 806 571"), phoneCore("0888806571"));
});
t("search (owner 07.12.2026): numbers / codes / e-mail EXACT, names similar in both alphabets", () => {
  const a = o([jewel], { order_ref: "LR-9TZRX77T", name: "Васил Петров", phone: "0899123977", email: "vasil@abv.bg", tracking_number: "1051234567890" });
  const b = o([jewel], { order_ref: "LR-9TZRX77Q", name: "Vasil Georgiev", phone: "0877977000", email: "v.g@gmail.com" });
  const c = o([jewel], { order_ref: "LR-AB12CD34", name: "Йордан Цветков", phone: "0888000111" });
  const hits = (q) => [a, b, c].filter((x) => orderMatches(x, q)).map((x) => x.order_ref);
  assert.deepEqual(hits("LR-9TZRX77T"), ["LR-9TZRX77T"]);          // was: every phone with "977" too
  assert.deepEqual(hits("9tzrx77t"), ["LR-9TZRX77T"]);
  assert.deepEqual(hits("lr 9tzrx77t"), ["LR-9TZRX77T"]);
  assert.deepEqual(hits("LR-9TZRX"), ["LR-9TZRX77T", "LR-9TZRX77Q"]); // while typing: the start of a number narrows
  assert.deepEqual(hits("LR-AB12"), ["LR-AB12CD34"]);
  assert.deepEqual(hits("LR-AB"), ["LR-AB12CD34"]);                // no digit yet, still an order number
  assert.deepEqual(hits("ab12cd"), ["LR-AB12CD34"]);
  assert.deepEqual(hits("TZRX77"), []);                             // a piece from the middle is not a match
  assert.deepEqual(hits("12CD34"), []);
  assert.deepEqual(hits("1051234567890"), ["LR-9TZRX77T"]);         // tracking, whole
  assert.deepEqual(hits("105123"), []);
  assert.deepEqual(hits("+359 899 123 977"), ["LR-9TZRX77T"]);
  assert.deepEqual(hits("977"), []);                                // 3 digits are not a phone
  // owner 09.12.2026: a phone narrows while it is typed (from 4 digits), and a number copied with invisible marks still works
  for (const q of ["0899", "089912", "0899123", "0899 123 9", "+359899", "‪+359 899 123 977‬", "0899\u00a0123\u00a0977"]) assert.deepEqual(hits(q), ["LR-9TZRX77T"], q);
  assert.deepEqual(hits("0877"), ["LR-9TZRX77Q"]); assert.deepEqual(hits("088"), []);
  assert.deepEqual(hits("vasil@abv.bg"), ["LR-9TZRX77T"]);
  assert.deepEqual(hits("vasil@abv"), []);
  for (const q of ["Васил", "Vasil", "Wasil", "Vassil", "васил"]) assert.deepEqual(hits(q), ["LR-9TZRX77T", "LR-9TZRX77Q"], q);
  for (const q of ["Йордан", "Yordan", "Jordan", "Iordan", "Tsvetkov", "Cvetkov", "Tzvetkov", "Цветков"]) assert.deepEqual(hits(q), ["LR-AB12CD34"], q);
  assert.deepEqual(hits("Георгиев"), ["LR-9TZRX77Q"]);
  assert.deepEqual(hits("Petrov"), ["LR-9TZRX77T"]);
  // owner 08.12.2026: "николай денисов" must find "Nikolai Denisov", words in any order, every word needed
  const nd = o([jewel], { order_ref: "LR-JRT4CA44", name: "Nikolai Denisov", phone: "0896947358", city: "Хисаря" });
  for (const q of ["николай денисов", "Николай Денисов", "nikolay denisov", "денисов николай", "денисов хисаря"]) assert.equal(orderMatches(nd, q), true, q);
  for (const q of ["николай петров", "иван денисов"]) assert.equal(orderMatches(nd, q), false, q);
});
console.log(`\nok: ${n} checks`);
