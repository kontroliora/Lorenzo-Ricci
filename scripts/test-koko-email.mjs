// npm run test:koko - who gets the new-order e-mail (lib/koko/email.ts for Коко, lib/partner/email.ts for the partner Деивид).
//   watch only -> Коко only · women's jewellery only -> partner only · mixed -> both · fake -> nobody (+ an unpaid card attempt -> nobody).
// Pure rules on plain rows, no database. Options:
//   --html <file>          also writes Коко's e-mail of the mixed order to <file> (to look at it)
//   --send <test address>  also SENDS that e-mail to the given TEST address through Resend (e.g. delivered@resend.dev). Never the real one.
import assert from "node:assert/strict";
import fs from "node:fs";
import { kokoSkipReason, kokoSubject, buildKokoOrderEmail, kokoOrderUrl, kokoView, KOKO_ENV, TEST_RE } from "../lib/koko/email.ts";
import { partnerVisible, partnerView } from "../lib/partner/orders.ts";

const base = {
  created_at: "2026-12-01T10:15:00.000Z", name: "Иван Петров", phone: "0888 123 456", city: "София", post_code: "1000",
  address: "Еконт офис София - Младост 1", courier: "office", shipping_method: "econt_office", ship_country: "BG",
  payment_method: "cod", payment_status: "unpaid", status: "new", shipping_cost: 0, excluded_from_stock: false,
};
const watch = { slug: "yachting-black", name: "Yachting Black", sku: "LR-YB", quantity: 1, price: 140 };
const jewel = { slug: "bracelet-verdis-gold", name: "Гривна Verdis", sku: "", quantity: 1, price: 59 };
const gift  = { slug: "cardholder-bianco", name: "Кардхолдър Bianco", sku: "LR-CB", quantity: 1, price: 0, gift: true };
const order = (ref, items, extra = {}) => ({ ...base, order_ref: ref, items, total: items.reduce((s, i) => s + (i.gift ? 0 : i.price * i.quantity), 0), ...extra });

const who = (row) => ({ koko: kokoSkipReason(row) === null, partner: partnerVisible(row) });
const cases = [
  ["watch only",               order("LR-TESTW001", [watch, gift]),                               { koko: true,  partner: false }],
  ["women's jewellery only",   order("LR-TESTJ002", [jewel]),                                      { koko: false, partner: true  }],
  ["mixed",                    order("LR-TESTM003", [watch, jewel, gift]),                         { koko: true,  partner: true  }],
  ["fake (watch)",             order("LR-TESTF004", [watch], { excluded_from_stock: true }),        { koko: false, partner: true  }],
  ["test order by name",       order("LR-TESTN007", [watch], { name: "Тест Поръчка" }),           { koko: false, partner: true  }],
  ["unpaid card (watch)",      order("LR-TESTC005", [watch], { payment_method: "card", payment_status: "expired", status: "cancelled" }), { koko: false, partner: false }],
  ["paid card (watch)",        order("LR-TESTP006", [watch], { payment_method: "card", payment_status: "paid", status: "confirmed" }),    { koko: true,  partner: false }],
];
for (const [label, row, want] of cases) {
  const got = who(row);
  // The partner side of a FAKE order is the partner's existing rule (unchanged by this task); Коко must get nothing.
  if (label.startsWith("fake") || label.startsWith("test order")) { assert.equal(got.koko, false, `${label}: Коко`); console.log(`  ${label.padEnd(24)} Коко: no  (fake)`); continue; }
  assert.deepEqual(got, want, label);
  console.log(`  ${label.padEnd(24)} Коко: ${got.koko ? "yes" : "no "}  partner: ${got.partner ? "yes" : "no"}`);
}
assert.equal(kokoSkipReason(cases[3][1]), "fake");
assert.equal(kokoSkipReason(cases[1][1]), "not-main");
for (const n of ["Тест Поръчка", "test", "ПРОБА", "fake order"]) assert.ok(TEST_RE.test(n), `test name: ${n}`);
for (const n of ["Иван Тестов", "Testa Maria", "Пробанова"]) assert.ok(!TEST_RE.test(n), `real name: ${n}`);

// The e-mail (01.12.2026: HIS PARCEL only, lib/shipment-split.ts): his lines (the gift too), the amount HIS parcel collects, the
// mixed note, the panel button - never Деивид's lines or amount, never the order total or any other money figure.
const mixed = kokoView(cases[2][1]);
assert.equal(kokoSubject(mixed), "Нова поръчка LR-TESTM003 – Yachting Black (+1)");   // watch + its gift; the Verdis is Деивид's
assert.equal(kokoSubject(kokoView(order("LR-ONE", [watch]))), "Нова поръчка LR-ONE – Yachting Black");
const html = buildKokoOrderEmail(mixed);
for (const s of ["Иван Петров", "0888 123 456", "Младост 1", "НАЛОЖЕН ПЛАТЕЖ", "€140.00", "подарък", "Кардхолдър Bianco", "Смесена поръчка — другата част се праща отделно", "Отвори в панела", kokoOrderUrl("LR-TESTM003")]) assert.ok(html.includes(s), `e-mail has ${s}`);
for (const s of ["оборот", "печалба", "ROAS", "Общо поръчка", "Отстъпки", "€199.00", "€59.00", "Verdis"]) assert.ok(!html.includes(s), `e-mail must not have ${s}`);
assert.ok(!buildKokoOrderEmail(kokoView(order("LR-W", [watch]))).includes("Смесена"), "one-group order: no mixed note");
assert.ok(buildKokoOrderEmail(kokoView(cases[5][1])).includes("ПЛАТЕНО С КАРТА"));
// the partner's view of the same mixed order: only the Verdis and its amount
const pm = partnerView(cases[2][1]);
assert.ok(pm.items.length === 1 && /Verdis/.test(pm.items[0].model), "partner: the Verdis only");
assert.ok(pm.items.every((i) => i.collection) && pm.payment.collect === 59 && pm.mixed, "partner: only his parcel");

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
if (arg("--html")) { fs.writeFileSync(arg("--html"), html); console.log(`  e-mail written to ${arg("--html")}`); }
if (arg("--send")) {
  const to = arg("--send");
  if (process.env[KOKO_ENV] && to.trim().toLowerCase() === process.env[KOKO_ENV].trim().toLowerCase()) throw new Error("--send must be a TEST address, not the real one");
  const { sendWithRetry } = await import("../lib/partner/email.ts");
  await sendWithRetry({ to: [to], subject: `[ТЕСТ] ${kokoSubject(mixed)}`, html });
  console.log(`  sent to the test address ${to}`);
}
console.log("ok - Коко: watch / mixed / paid card yes; women's only, fake, unpaid card no. Each e-mail holds only its own parcel.");
