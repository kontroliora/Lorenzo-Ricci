// npm run test:contents - what the Econt label says is in the parcel (lib/label-contents.ts, owner 29.12.2026). Pure; part of the label gate.
import assert from "node:assert";
import { labelContents, CONTENTS_FALLBACK, CONTENTS_MAX } from "../lib/label-contents.ts";
import { buildLabel } from "../lib/econt-shipping-core.ts";
import { splitOrder } from "../lib/shipment-split.ts";
let n = 0;
const eq = (a, b, m) => { assert.equal(a, b, m); n++; };
const TYPES = { "necklace-lumen-gold": "necklace", "bracelet-noctis-gold": "bracelet", "bracelet-linea-silver": "bracelet", "yachting-black": "watches", "yachting-white": "watches",
  "cardholder-onice": "cardholders", "wallet-rubino": "wallets", "clutch-torino": "bags", "set-lumen": "set", "ring-x": "ring", "earrings-x": "earrings" };
const typeOf = (s) => TYPES[s];
const L = (slug, quantity = 1, x = {}) => ({ slug, name: slug, quantity, price: 100, ...x });
const t = (...items) => labelContents(items, typeOf);
const NECK = "necklace-lumen-gold", BRAC = "bracelet-noctis-gold", WATCH = "yachting-black";

eq(t(L(NECK)), "Колие", "колие");
eq(t(L(BRAC)), "Гривна", "гривна");
eq(t(L(BRAC), L(NECK)), "Колие и гривна", "колие + гривна, в който и да е ред");
eq(t(L("set-lumen")), "Колие и гривна", "комплект по категория");
eq(t({ slug: "komplekt-1", name: "Комплект Lumen: колие и гривна", quantity: 1 }), "Колие и гривна", "комплект по име");
eq(t(L("set-lumen", 2)), "2 колиета и 2 гривни", "2 комплекта");
eq(t(L(WATCH)), "Часовник", "часовник");
eq(t(L(WATCH, 2)), "2 часовника", "2 часовника");
eq(t(L(WATCH), L("yachting-white")), "2 часовника", "2 часовника, различен цвят");
eq(t(L(BRAC), L("bracelet-linea-silver", 1, { price: 0, gift: true })), "2 гривни", "1+1 гривни на два реда");
eq(t(L(BRAC, 2)), "2 гривни", "1+1 гривни на един ред");
eq(t({ slug: BRAC, qty: 2 }), "2 гривни", "qty вместо quantity");
eq(t(L(BRAC), L(WATCH)), "Часовник и гривна", "часовник + гривна");
eq(t(L(BRAC), L(NECK), L(WATCH)), "Часовник, колие и гривна", "три вида");
eq(t(L(BRAC, 2), L(NECK)), "Колие и 2 гривни", "колие + 2 гривни");
eq(t(L("clutch-torino"), L("cardholder-onice", 1, { gift: true, price: 0 })), "Чанта и картодържател", "подаръкът се брои");
eq(t(L("wallet-rubino"), L("ring-x"), L("earrings-x")), "Пръстен, обеци и портфейл", "други видове");
eq(t(L("earrings-x", 2)), "2 чифта обеци", "обеци");

// no category: the slug, then the name
eq(t({ slug: "nov-1", name: "Гривна Новата – Злато", quantity: 1 }), "Гривна", "без категория: по име");
eq(t({ slug: "", name: "Часовник Test 18К", quantity: 1 }), "Часовник", "без slug: по име");
eq(t({ slug: "x", name: "ПОДАРЪК: Кардхолдър Ambra (безплатно) към клъч Torino" }), "Картодържател", "подаръкът, не продуктът към него");
eq(t({ slug: "x", name: "ПОДАРЪК: Портфейл за карти Ambra" }), "Картодържател", "портфейл за карти");
eq(labelContents([L("bracelet-new")], () => "jewellery"), "Гривна", "само „бижута“: по slug");
eq(t({ slug: "zzz", name: "Нещо" }), CONTENTS_FALLBACK, "неизвестен вид");
eq(t(L(BRAC), { slug: "zzz", name: "Нещо" }), "Гривна и аксесоар", "известен + неизвестен");
for (const bad of [null, undefined, [], [null], "x", [{}]]) eq(labelContents(bad, typeOf), CONTENTS_FALLBACK, "никога не спира товарителница");
eq(labelContents([L(BRAC)], () => { throw new Error("x"); }), CONTENTS_FALLBACK, "грешка в каталога");

// never a model / metal / price; within the limit
const all = t(...Object.keys(TYPES).map((s) => L(s, 12)), { slug: "zzz", name: "Злато 18К €99", quantity: 12 });
assert.ok(all.length <= CONTENTS_MAX && !/злато|сребро|18|€|lumen/i.test(all), all); n++;
assert.match(all, / и др\.$/); n++;

// a mixed order: each label says only what is in ITS parcel; the rest of the label does not depend on the text
const order = { id: 1, order_ref: "T-1", status: "confirmed", name: "Иван Иванов", phone: "0888111222", source_site: "lorenzo-ricci", courier: "econt", econt_office_code: "1080",
  address: "Офис на Еконт", city: "София", payment_method: "cod", total: 284, subtotal: 279, shipping_cost: 5, items: [L(WATCH, 1), L(NECK), L(BRAC, 2)] };
const said = Object.fromEntries(splitOrder(order).map((p) => {
  const r = buildLabel({ ...order, items: p.items, cod_override: p.cod }, { client: { name: "Лоренцо Ричи ЕООД", phones: ["1"] }, officeCode: "4640", cdAgreement: "CD1" }, (s) => (s === WATCH ? "watches" : "jewellery"), "1080", null, typeOf);
  assert.ok("label" in r, r.error);
  return [p.group, r.label.shipmentDescription];
}));
eq(said.fulfillment, "Часовник", "смесена: Коко");
eq(said.partner, "Колие и 2 гривни", "смесена: Деивид");
console.log(`test:contents OK (${n} checks)`);
