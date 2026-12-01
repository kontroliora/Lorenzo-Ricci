// npm run test:staff - Коко and Деивид in the owner's panel (lib/staff-scope.ts, lib/staff-paths.ts). Pure rules, no database.
//   Деивид = only-new-collection orders; Коко = every other order, MIXED included; the two never overlap and miss nothing.
//   Pages: only Поръчки + За пращане днес. Carts and "Създай поръчка" follow the same split.
import assert from "node:assert/strict";
import { orderInScope, cartInScope, productAllowed, parcelGroupOf, senderGroupOfStaff, staffGroupOf } from "../lib/staff-scope.ts";
import { staffPathAllowed, STAFF_HOME } from "../lib/staff-paths.ts";
import { STAFF_GROUP_LABEL } from "../lib/staff-scope.ts";
import { pickupInfoOf } from "../lib/partner/pickup.ts";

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
console.log(`\nok: ${n} checks`);
