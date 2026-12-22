// npm run test:cancel-nolabel (owner 22.12.2026): "Анулирай поръчката" on a confirmed order WITHOUT a waybill. The case: LR-DJUMUU5A,
// Econt does not take the address, the customer gave up, the order could not be taken off "За изпълнение". In-memory rows, no database.
import assert from "node:assert/strict";
import fs from "node:fs";
const { hasNoLabel, noDeliveryReason, kokoCancelBlock, NO_DELIVERY_REASON } = await import("../lib/cancel-no-label.ts");
const { shipCancelTarget, listShipToday } = await import("../lib/ship-today.ts");
const { restockOrderOnce } = await import("../lib/shipments.ts");
const { heldLines } = await import("../lib/stock-ledger.ts");
const { retryLabelsAuto, createShipmentLabel } = await import("../lib/econt-shipping.ts");

const SUSP = "Еконт: Приемът е временно преустановен: ... 24 ч нови опити без успех: звънни на клиента да избере офис на Еконт.";
const WATCH = [{ slug: "yachting-blue", name: "Yachting Blue", price: 74, quantity: 1 }, { slug: "cardholder-marina", name: "ПОДАРЪК: Marina", price: 0, quantity: 1, gift: true, giftFor: "yachting-blue" }];
const JEWEL = [{ slug: "bracelet-noctis-gold", name: "Noctis", price: 104, quantity: 1 }];

// a tiny stand-in for supabase-js over two tables
function db(tables) {
  return { tables, rpc: async () => ({ data: null, error: null }), from(name) {
    const rows = tables[name] ??= []; const t = []; let patch = null, one = false;
    const q = new Proxy({}, { get(_, k) {
      if (k === "then") return (ok, bad) => { const hit = rows.filter((r) => t.every((f) => f(r))); if (patch) hit.forEach((r) => Object.assign(r, patch)); return Promise.resolve({ data: one ? (hit[0] ? { ...hit[0] } : null) : hit.map((r) => ({ ...r })), error: null, count: hit.length }).then(ok, bad); };
      return (a, b, c) => {
        if (k === "update") patch = a;
        if (k === "insert") rows.push(...[a].flat());
        if (k === "eq") t.push((r) => r[a] === b);
        if (k === "neq") t.push((r) => r[a] !== b);
        if (k === "in") t.push((r) => b.includes(r[a]));
        if (k === "is") t.push((r) => (r[a] ?? null) === b);
        if (k === "not") t.push((r) => (r[a] ?? null) !== c);
        if (k === "lt") t.push((r) => String(r[a]) < String(b));
        if (k === "gte") t.push((r) => String(r[a]) >= String(b));
        if (k === "maybeSingle" || k === "single") one = true;
        return q;
      };
    } });
    return q;
  } };
}
const order = (o = {}) => ({ id: 1, order_ref: "LR-T1", status: "confirmed", name: "Тест Тестова", city: "Паталеница", address: "ул. 22", phone: "0888000000", shipping_method: "Доставка чрез Еконт до адрес", items: WATCH, total: 79, subtotal: 74, shipping_cost: 5, payment_method: "cod", payment_status: "unpaid", source_site: "lorenzo-ricci", created_at: "2026-12-10T09:51:31Z", is_international: false, excluded_from_stock: false, ...o });
const parcel = (p = {}) => ({ id: 10, order_id: 1, ship_group: "fulfillment", items: WATCH, goods_amount: 74, shipping_amount: 5, cod_amount: 79, mixed: false, status: "pending", econt_label_status: "error", econt_label_error: SUSP, econt_shipment_number: null, tracking_number: null, handed_over_at: null, restocked_at: null, created_at: "2026-12-10T09:53:53Z", updated_at: "2026-12-12T12:45:24Z", ...p });
const target = (o, p, group, koko, extra = []) => shipCancelTarget(db({ orders: [order(o)], order_shipments: [parcel(p), ...extra] }), group, 10, koko);

// 1. the rule
assert.equal(noDeliveryReason(parcel()), NO_DELIVERY_REASON);
assert.equal(NO_DELIVERY_REASON, "Еконт не доставя до адреса");
assert.equal(noDeliveryReason(parcel({ econt_label_error: "Липсва телефон на клиента." })), null, "another error is not „не доставя“");
assert.equal(noDeliveryReason(parcel({ econt_label_status: "cancelled" })), null);
for (const st of ["none", "error", "cancelled", null]) assert.ok(hasNoLabel(parcel({ econt_label_status: st })), String(st));
for (const st of ["created", "pending"]) assert.ok(!hasNoLabel(parcel({ econt_label_status: st })), st);
assert.ok(!hasNoLabel(parcel({ tracking_number: "1055" })), "a typed waybill counts");
assert.equal(kokoCancelBlock(parcel()), null);

// 2. who may cancel what (the server check)
{
  const r = await target({}, {}, "main", true);
  assert.deepEqual(r, { ok: true, orderId: 1, ref: "LR-T1", reason: NO_DELIVERY_REASON }, "Коко: his confirmed order without a waybill");
}
assert.equal((await target({}, { econt_label_status: "created", econt_shipment_number: "1055" }, "main", true)).ok, false, "Коко: with a waybill as before");
assert.equal((await target({}, { econt_label_status: "pending" }, "main", true)).ok, false, "Коко: a waybill is being made right now");
assert.equal((await target({}, { mixed: true }, "main", true)).ok, false, "Коко: never a mixed order");
assert.equal((await target({}, { ship_group: "partner", items: JEWEL }, "main", true)).ok, false, "Коко: never Деивид's parcel");
assert.equal((await target({ items: JEWEL }, { ship_group: "partner", items: JEWEL }, "womens_jewelry", false)).ok, true, "Деивид: his own");
assert.equal((await target({ items: JEWEL }, { ship_group: "partner", items: JEWEL, econt_label_status: "created", econt_shipment_number: "1055" }, "womens_jewelry", false)).ok, true, "Деивид: with a waybill as before");
assert.equal((await target({}, {}, "womens_jewelry", false)).ok, false, "Деивид: never Коко's parcel");
assert.equal((await target({ payment_method: "card", payment_status: "paid" }, {}, "main", true)).ok, false, "a card-paid order: the owner only");
assert.equal((await target({ status: "cancelled" }, {}, "main", true)).ok, false, "a second press finds nothing to cancel");

// 3. the stock comes back exactly once, the gift included
{
  const sb = db({ order_shipments: [parcel()] }); const back = [];
  const put = async (it) => { back.push(...heldLines(it)); };
  await Promise.all([restockOrderOnce(sb, 1, WATCH, put), restockOrderOnce(sb, 1, WATCH, put)]);
  await restockOrderOnce(sb, 1, WATCH, put);
  assert.deepEqual(back, [{ slug: "yachting-blue", qty: 1 }, { slug: "cardholder-marina", qty: 1 }]);
}

// 4. cancelled: off the list, and the cron never makes a label for it (even one still due for a retry)
{
  const sb = db({ orders: [order()], order_shipments: [parcel()] });
  const rows = await listShipToday(sb, "main");
  assert.equal(rows.length, 1); assert.equal(rows[0].cancelReason, NO_DELIVERY_REASON);
}
process.env.ECONT_LABELS_MODE = "demo";
{
  const due = SUSP.replace("24 ч нови опити без успех: звънни на клиента да избере офис на Еконт.", "Нов опит автоматично на всеки 2 ч за 24 ч (опит 3 от 13).");
  const sb = db({ orders: [order({ status: "cancelled" })], order_shipments: [parcel({ status: "cancelled", econt_label_error: due })] });
  assert.equal((await listShipToday(sb, "main")).length, 0);
  assert.equal((await retryLabelsAuto(sb)).tried, 0);
  assert.equal((await createShipmentLabel(sb, 10)).ok, false);
  assert.equal(sb.tables.order_shipments[0].econt_shipment_number, null);
}

// the reason row reads well in the order's history
const { actionText } = await import("../lib/admin-names.ts");
assert.equal(actionText({ old_status: "отказ", new_status: `причина: ${NO_DELIVERY_REASON} (Коко)` }), "Отказ, причина: Еконт не доставя до адреса (Коко)");

// 5. the screen and the action are wired to it
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
assert.match(read("app/lr-panel-v8m3q/orders/page.tsx"), /cancel: adminShipCancel\.bind\(null, asked\), cancelNoLabelOnly: staff === "koko"/);
const act = read("app/lr-panel-v8m3q/za-prashtane/actions.ts");
assert.match(act, /shipCancelTarget\(sb, sc\.group, id, koko\)/);
assert.match(act, /logShipCancel\(/);
assert.match(read("app/lr-panel-v8m3q/orders/actions.ts"), /наличността НЕ се върна автоматично/);
console.log("cancel-no-label: всички проверки минаха");
