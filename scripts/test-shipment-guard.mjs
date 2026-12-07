// npm run test:guard - "Пазач на пратките" (lib/shipment-guard.ts) on sample data: every one of the 10 checks, the quiet cases,
// and the notify rules (once, again on change / after 24 h, "Решено" hides). Pure: no Econt, no database, no Telegram.
import assert from "node:assert";
import { findProblems, planNotifications, buildMessages, isDigestHour, inHours } from "../lib/shipment-guard.ts";

const H = 3_600_000;
const NOW = Date.parse("2026-12-05T10:00:00Z");   // 12:00 Sofia
const iso = (hAgo) => new Date(NOW - hAgo * H).toISOString();
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log("  ✓", m); };

const watch = [{ slug: "yachting-blue", name: "Yachting Blue", price: 74, quantity: 1 }];
const jewel = [{ slug: "bracelet-noctis-gold", name: "Гривна Noctis Gold", price: 104, quantity: 1 }];
let id = 100;
const order = (o) => ({ id: ++id, order_ref: `LR-T${id}`, name: `Клиент ${id}`, phone: `08880000${id}`, status: "confirmed", created_at: iso(60),
  items: watch, total: 79, shipping_cost: 5, payment_method: "cod", payment_status: "unpaid", source_site: "lorenzo-ricci", ...o });
const wb = (awb, o, w = {}) => ({ awb, phone: o.phone, name: o.name, cod: 74, createdMs: NOW - 30 * H, statusText: "", ...w });
const acc = (a = true, f = false) => ({ accepted: a, finished: f, senderOffice: "1164", text: null });

function run({ orders, waybills = [], statuses = {}, parcels = [], confirmedAt = {} }) {
  return findProblems({ now: NOW, orders, waybills, parcels, statuses: new Map(Object.entries(statuses)), confirmedAt: new Map(Object.entries(confirmedAt).map(([k, v]) => [Number(k), v])) });
}
const has = (ps, check, key) => ps.some((p) => p.check === check && (!key || p.key === key));

console.log("checks:");
// 0. a correct order: COD 74 (79 − €5), linked, accepted, shipped -> nothing
{
  const o = order({ status: "shipped", tracking_number: "1000000000001", shipped_at: iso(30) });
  const ps = run({ orders: [o], waybills: [wb("1000000000001", o)], statuses: { "1000000000001": acc() } });
  ok(ps.length === 0, "a correct shipped order raises nothing");
}
// 1. wrong COD
{
  const o = order({ status: "shipped", tracking_number: "1000000000002", shipped_at: iso(5) });
  const ps = run({ orders: [o], waybills: [wb("1000000000002", o, { cod: 90 })], statuses: { "1000000000002": acc() } });
  ok(has(ps, 1) && ps[0].urgent && ps[0].who === "Коко", "1: COD €90 instead of €74 -> urgent, Коко");
  const ps2 = run({ orders: [o], waybills: [wb("1000000000002", o, { cod: 75.5 })], statuses: { "1000000000002": acc() } });
  ok(!has(ps2, 1), "1: within €2 is fine");
  const old = run({ orders: [o], waybills: [wb("1000000000002", o, { cod: 79, createdMs: Date.parse("2026-12-01T10:00:00Z") })], statuses: { "1000000000002": acc() } });
  ok(!has(old, 1), "1: before 02.12 the €5 inside the COD is still fine");
  const fin = run({ orders: [o], waybills: [wb("1000000000002", o, { cod: 90 })], statuses: { "1000000000002": acc(true, true) } });
  ok(has(fin, 1) && !fin[0].urgent, "1: an already delivered parcel goes to the summary, not urgent");
  const exc = run({ orders: [o], waybills: [wb("1055318748365", o, { cod: 109 })], statuses: {} });
  ok(!has(exc, 1), "1: the three owner-approved old-way labels are never flagged");
}
// 1 on a mixed order (owner, 02.12.2026): the SUM of both waybills vs the order, never each parcel alone
{
  const o = order({ items: [...watch, ...jewel], total: 183, status: "shipped" });
  const parcels = [
    { order_id: o.id, ship_group: "fulfillment", status: "shipped", tracking_number: "1000000000003", cod_amount: 79, shipping_amount: 5, shipped_at: iso(30) },
    { order_id: o.id, ship_group: "partner", status: "shipped", tracking_number: "1000000000004", cod_amount: 104, shipping_amount: 0, shipped_at: iso(30) },
  ];
  const st = { "1000000000003": acc(), "1000000000004": acc() };
  ok(run({ orders: [o], parcels, waybills: [wb("1000000000003", o, { cod: 74 }), wb("1000000000004", o, { cod: 104 })], statuses: st }).length === 0, "1: mixed: 74 + 104 = 178 = total − €5 -> fine");
  ok(run({ orders: [o], parcels, waybills: [wb("1000000000003", o, { cod: 79 }), wb("1000000000004", o, { cod: 104 })], statuses: st }).length === 0, "1: mixed: 79 + 104 = 183 = total -> fine");
  const free = order({ items: [...watch, ...jewel], total: 133, shipping_cost: 0, status: "shipped" });
  ok(!run({ orders: [free], waybills: [wb("1000000000080", free, { cod: 19 }), wb("1000000000081", free, { cod: 105 })], statuses: { "1000000000080": acc(), "1000000000081": acc() } }).some((p) => p.check === 1), "1: free-delivery mixed order, both parts €4-5 under (124 of 133) -> accepted");
  const bad = run({ orders: [o], parcels, waybills: [wb("1000000000003", o, { cod: 74 }), wb("1000000000004", o, { cod: 150 })], statuses: st });
  ok(bad.length === 1 && bad[0].check === 1 && bad[0].urgent && bad[0].who === "Коко и Деивид", "1: mixed: 74 + 150 ≠ 178/183 -> urgent");
  // pre-split order: ONE fulfillment parcel holding the whole total, Коко's waybill = his part only -> not an error by itself
  const pre = order({ items: [...watch, ...jewel], total: 183, status: "shipped", tracking_number: "1000000000005" });
  const preParcels = [{ order_id: pre.id, ship_group: "fulfillment", status: "shipped", tracking_number: "1000000000005", cod_amount: 183, shipping_amount: 5, shipped_at: iso(30) }];
  ok(!has(run({ orders: [pre], parcels: preParcels, waybills: [wb("1000000000005", pre, { cod: 74 })], statuses: { "1000000000005": acc() } }), 1), "1: pre-split mixed order, Коко's waybill = his part -> no COD alarm");
}
// 1: panel label or hand-made, before or after 54521ea: the full amount or amount − delivery are both right (±€2)
{
  const o = order({ status: "shipped", shipped_at: iso(5) });
  const p = (awb, pdf) => [{ order_id: o.id, ship_group: "fulfillment", status: "shipped", tracking_number: awb, cod_amount: 79, shipping_amount: 5, shipped_at: iso(5), econt_label_pdf_url: pdf ? "https://x/label.pdf" : null }];
  const before = Date.parse("2026-12-02T08:00:00Z"), after = Date.parse("2026-12-02T09:00:00Z");
  const t = (awb, pdf, cod, createdMs) => has(run({ orders: [o], parcels: p(awb, pdf), waybills: [wb(awb, o, { cod, createdMs })], statuses: { [awb]: acc() } }), 1);
  ok(!t("1000000000050", true, 79, before) && !t("1000000000050", true, 74, after) && !t("1000000000052", false, 74, after) && !t("1000000000052", false, 79, before), "1: €79 or €74 both fine (panel or hand-made, before or after 54521ea)");
  ok(t("1000000000052", false, 0, after) && t("1000000000052", false, 60, after) && t("1000000000050", true, 39, before), "1: €0 / €60 / €39 are wrong");
}
// 1/2: a returned parcel (Econt zeroes the COD) is never a money problem; a waybill to our own phone is never anything
{
  const o = order({ status: "returning", tracking_number: "1000000000060", shipped_at: iso(200) });
  ok(!run({ orders: [o], waybills: [wb("1000000000060", o, { cod: 0 })], statuses: { "1000000000060": { ...acc(true, true), returned: true } } }).length, "1: returned parcel with COD €0 -> nothing");
  ok(has(run({ orders: [o], waybills: [wb("1000000000060", o, { cod: 0 })], statuses: { "1000000000060": acc(true, false) } }), 1), "1: same €0 on a parcel still going to the customer -> flagged");
  ok(!run({ orders: [], waybills: [{ awb: "1000000000061", phone: "+359 883 300 067", name: "Деивид", cod: 0, createdMs: NOW - 5 * H, statusText: "" }], statuses: {} }).length, "6: waybill to Деивид's own phone 0883300067 -> nothing");
}
// owner rules 02.12.2026: free-delivery orders shipped €4-5 under total; an order split in two parcels whose sum = total
{
  const o = order({ status: "shipped", tracking_number: "1000000000070", shipped_at: iso(5), total: 115, shipping_cost: 0 });
  const t = (cod) => has(run({ orders: [o], waybills: [wb("1000000000070", o, { cod })], statuses: { "1000000000070": acc() } }), 1);
  ok(!t(110) && !t(111) && !t(115) && t(100), "1: free-delivery order €115: €110/€111 accepted, €100 not");
  const paid = order({ status: "shipped", tracking_number: "1000000000071", shipped_at: iso(5), total: 115, shipping_cost: 5 });
  ok(has(run({ orders: [paid], waybills: [wb("1000000000071", paid, { cod: 105 })], statuses: { "1000000000071": acc() } }), 1), "1: an order WITH a delivery fee: €105 for €115 is still wrong");
  const two = order({ status: "shipped", tracking_number: "1000000000073", shipped_at: iso(5), total: 198, shipping_cost: 0, items: [{ slug: "yachting-white", price: 79, quantity: 1 }, { slug: "golden-eclipse", price: 119, quantity: 1 }] });
  const ps = run({ orders: [two], waybills: [wb("1000000000072", two, { cod: 100 }), wb("1000000000073", two, { cod: 98 })], statuses: { "1000000000072": acc(), "1000000000073": acc() } });
  ok(!has(ps, 1) && !has(ps, 5), "1/5: split in two parcels, €100 + €98 = €198 -> no COD alarm, no duplicate");
  const dup = run({ orders: [two], waybills: [wb("1000000000072", two, { cod: 198 }), wb("1000000000073", two, { cod: 198 })], statuses: { "1000000000072": acc(), "1000000000073": acc() } });
  ok(has(dup, 5), "5: two waybills of the full €198 each -> still a duplicate");
}
// one parcel for two orders of the same customer; a one-digit phone typo
{
  const a = order({ status: "completed", tracking_number: "1000000000090", total: 109, items: jewel, created_at: iso(100) });
  const b = order({ status: "completed", tracking_number: "1000000000090", total: 109, items: jewel, phone: a.phone, created_at: iso(99) });
  ok(!has(run({ orders: [a, b], waybills: [wb("1000000000090", a, { cod: 218, createdMs: NOW - 90 * H })], statuses: { "1000000000090": acc(true, true) } }), 1), "1: €218 = two €109 orders of the same customer in one parcel -> fine");
  const t = order({ status: "shipped", tracking_number: "1000000000091", phone: "08886745050", shipped_at: iso(3) });
  ok(!has(run({ orders: [t], waybills: [wb("1000000000091", t, { phone: "0886745050" })], statuses: { "1000000000091": acc() } }), 4), "4: 08886745050 vs 0886745050 = typo, not someone else's phone");
}
// 2. card order with COD
{
  const o = order({ payment_method: "card", payment_status: "paid", stripe_payment_intent: "pi_1", tracking_number: "1000000000005", status: "shipped", shipped_at: iso(3) });
  const ps = run({ orders: [o], waybills: [wb("1000000000005", o, { cod: 79 })], statuses: { "1000000000005": acc() } });
  ok(has(ps, 2) && ps[0].urgent && !has(ps, 1), "2: paid card + COD €79 -> urgent (and not also check 1)");
  ok(ps.find((p) => p.check === 2)?.task?.person != null && /наложен/.test(ps.find((p) => p.check === 2).task.text), "2: a task for the one who ships it (owner 08.12.2026)");
  const fine = run({ orders: [o], waybills: [wb("1000000000005", o, { cod: 0 })], statuses: { "1000000000005": acc() } });
  ok(fine.length === 0, "2: paid card + COD 0 is fine");
}
// 3. cancelled / fake, accepted
{
  const o = order({ status: "cancelled", tracking_number: "1000000000006" });
  ok(has(run({ orders: [o], waybills: [wb("1000000000006", o)], statuses: { "1000000000006": acc() } }), 3), "3: cancelled order, linked waybill accepted -> urgent");
  ok(!has(run({ orders: [o], waybills: [wb("1000000000006", o)], statuses: { "1000000000006": acc(false) } }), 3), "3: not accepted yet -> nothing (can still be annulled)");
  const f = order({ status: "confirmed", excluded_from_stock: true });
  const ps = run({ orders: [f], waybills: [wb("1000000000007", f)], statuses: { "1000000000007": acc() } });
  ok(has(ps, 3) && /фалшива/.test(ps[0].text), "3: fake order, waybill made in the Econt app (by phone), accepted");
  ok(/връщане/.test(ps.find((p) => p.check === 3)?.task?.text ?? ""), "3: task: ask Econt to send it back (owner 08.12.2026)");
  const again = order({ phone: f.phone, status: "confirmed", created_at: iso(40) });
  ok(!has(run({ orders: [f, again], waybills: [wb("1000000000007", f)], statuses: { "1000000000007": acc() } }), 3), "3: same customer has a live order too -> not flagged as cancelled");
}
// 4. someone else's phone
{
  const o = order({ status: "shipped", tracking_number: "1000000000008", shipped_at: iso(3) });
  const ps = run({ orders: [o], waybills: [wb("1000000000008", o, { phone: "+359 899 111 222", name: "Друг Човек" })], statuses: { "1000000000008": acc() } });
  ok(has(ps, 4) && !ps[0].urgent, "4: waybill phone 0899111222 vs order phone -> flagged");
  ok(ps.find((p) => p.check === 4)?.task != null, "4: task to check the number (owner 08.12.2026)");
  const same = run({ orders: [{ ...o, phone: "0899111222" }], waybills: [wb("1000000000008", o, { phone: "+359899111222" })], statuses: { "1000000000008": acc() } });
  ok(!has(same, 4), "4: +359… and 0… are the same phone");
}
// 5. two waybills for one order (one typed in, one duplicate from the app)
{
  const o = order({ status: "shipped", tracking_number: "1000000000009", shipped_at: iso(3) });
  const ps = run({ orders: [o], waybills: [wb("1000000000009", o), wb("1000000000010", o)], statuses: { "1000000000009": acc(), "1000000000010": acc(false) } });
  ok(has(ps, 5) && ps.find((p) => p.check === 5).sig === "1000000000009,1000000000010", "5: 2 waybills, 1 parcel -> duplicate");
  const m = order({ items: [...watch, ...jewel], total: 183 });
  ok(!has(run({ orders: [m], waybills: [wb("1000000000011", m), wb("1000000000012", m)] }), 5), "5: a mixed order may have 2");
  ok(has(run({ orders: [m], waybills: [wb("1000000000011", m), wb("1000000000012", m), wb("1000000000013", m)] }), 5), "5: …but not 3");
  ok(!has(run({ orders: [o], waybills: [wb("1000000000009", o), wb("1000000000010", o, { statusText: "Анулирана" })] }), 5), "5: an annulled waybill does not count");
}
// 6. waybill without order
{
  const o = order({});
  const ps = run({ orders: [o], waybills: [{ awb: "1000000000014", phone: "0877123456", name: "Непознат", cod: 50, createdMs: NOW - 5 * H, statusText: "" }], statuses: { "1000000000014": { ...acc(false), senderOffice: "4640" } } });
  ok(has(ps, 6) && ps.find((p) => p.check === 6).who === "Деивид", "6: unknown phone -> no order; office 4640 -> Деивид");
  ok(ps.find((p) => p.check === 6)?.task?.person === "Деивид", "6: task to Деивид (owner 08.12.2026)");
}
// 7. shipped but not accepted after 24 h
{
  const o = order({ status: "shipped", tracking_number: "1000000000015", shipped_at: iso(30) });
  ok(has(run({ orders: [o], waybills: [wb("1000000000015", o)], statuses: { "1000000000015": acc(false) } }), 7), "7: shipped 30 h ago, not accepted -> flagged");
  const y = order({ status: "shipped", tracking_number: "1000000000016", shipped_at: iso(10) });
  ok(!has(run({ orders: [y], waybills: [wb("1000000000016", y, { createdMs: NOW - 10 * H })], statuses: { "1000000000016": acc(false) } }), 7), "7: only 10 h -> wait");
  ok(!has(run({ orders: [o], waybills: [wb("1000000000015", o)], statuses: {} }), 7), "7: Econt did not answer -> unknown, not flagged");
  const late = order({ status: "shipped", tracking_number: "1000000000022", shipped_at: null });
  const lp = [{ order_id: late.id, ship_group: "fulfillment", status: "shipped", tracking_number: "1000000000022", cod_amount: 79, shipping_amount: 5, shipped_at: iso(18) }];
  ok(has(run({ orders: [late], parcels: lp, waybills: [wb("1000000000022", late, { createdMs: NOW - 200 * H })], statuses: { "1000000000022": acc(false) } }), 7), "7: parcel row backfilled 18 h ago but the waybill is 200 h old -> flagged");
}
// 7 + personal-profile suspicion (owner 05.12.2026): 48 h, staff office, nothing else of ours taken -> urgent (Telegram at once)
{
  const o = order({ status: "shipped", tracking_number: "1000000000031", shipped_at: iso(50) });
  const p7 = run({ orders: [o], waybills: [wb("1000000000031", o, { createdMs: NOW - 50 * H })], statuses: { "1000000000031": acc(false) } }).find((p) => p.check === 7);
  ok(p7 && p7.urgent && p7.text.includes("личния профил"), "7: 50 h at Коко's office, nothing else taken -> urgent personal-profile suspicion");
  const q = order({ status: "shipped", tracking_number: "1000000000032", shipped_at: iso(30) });
  const q7 = run({ orders: [q], waybills: [wb("1000000000032", q)], statuses: { "1000000000032": acc(false) } }).find((p) => p.check === 7);
  ok(q7 && !q7.urgent && !q7.text.includes("личния профил"), "7: 30 h -> not yet suspected");
  const r = order({ status: "shipped", tracking_number: "1000000000033", shipped_at: iso(50) });
  const r7 = run({ orders: [r], waybills: [wb("1000000000033", r, { createdMs: NOW - 50 * H })], statuses: { "1000000000033": { ...acc(false), senderOffice: "8020" } } }).find((p) => p.check === 7);
  ok(r7 && !r7.urgent, "7: owner's office 8020 -> no personal-profile suspicion");
  const t = order({ status: "shipped", tracking_number: "1000000000034", shipped_at: iso(50) });
  const t7 = run({ orders: [t], waybills: [wb("1000000000034", t, { createdMs: NOW - 50 * H }), wb("1000000000035", t, { createdMs: NOW - 40 * H })], statuses: { "1000000000034": acc(false), "1000000000035": acc(true) } }).find((p) => p.check === 7);
  ok(!t7 || !t7.urgent, "7: another waybill of ours to the customer was taken -> no suspicion");
}
// 7 for a parcel still "За изпълнение" with a label (found by phone / typed in): only the 48 h personal-profile suspicion
{
  const o = order({ status: "confirmed" });
  const lp = (h) => [{ order_id: o.id, ship_group: "fulfillment", status: "pending", econt_label_status: "created", econt_shipment_number: "1000000000041", cod_amount: 77, shipping_amount: 0, econt_label_created_at: iso(h) }];
  const a = run({ orders: [o], parcels: lp(50), waybills: [wb("1000000000041", o, { createdMs: NOW - 50 * H })], statuses: { "1000000000041": acc(false) } }).find((p) => p.check === 7);
  ok(a && a.urgent && a.text.startsWith("Етикетът"), "7: label 50 h old, still to ship, not taken -> personal-profile suspicion");
  const b = run({ orders: [o], parcels: lp(30), waybills: [wb("1000000000041", o, { createdMs: NOW - 30 * H })], statuses: { "1000000000041": acc(false) } }).find((p) => p.check === 7);
  ok(!b, "7: label 30 h old, still to ship -> nothing yet");
}
// 8. confirmed, no waybill after 48 h
{
  const o = order({ status: "confirmed" });
  ok(has(run({ orders: [o], confirmedAt: { [o.id]: NOW - 50 * H } }), 8), "8: confirmed 50 h ago, no waybill");
  ok(!has(run({ orders: [o], confirmedAt: { [o.id]: NOW - 20 * H } }), 8), "8: confirmed 20 h ago -> wait");
  ok(!has(run({ orders: [{ ...o, excluded_from_stock: true }], confirmedAt: { [o.id]: NOW - 50 * H } }), 8), "8: a fake order is not expected to ship");
  const ps = run({ orders: [o], confirmedAt: { [o.id]: NOW - 50 * H }, waybills: [wb("1000000000017", o)] });
  ok(has(ps, 8) && /не е въведена в панела/.test(ps.find((p) => p.check === 8).text), "8: a waybill exists by phone -> says it is not typed in");
  const l = order({ status: "confirmed" });
  ok(!has(run({ orders: [l], confirmedAt: { [l.id]: NOW - 50 * H }, parcels: [{ order_id: l.id, ship_group: "fulfillment", status: "pending", econt_shipment_number: "1000000000018", cod_amount: 79, shipping_amount: 5 }] }), 8), "8: a label on the parcel -> fine");
}
// 9. mixed half shipped
{
  const m = order({ items: [...watch, ...jewel], total: 183, status: "confirmed" });
  const parcels = [
    { order_id: m.id, ship_group: "fulfillment", status: "shipped", tracking_number: "1000000000019", cod_amount: 79, shipping_amount: 5, shipped_at: iso(50) },
    { order_id: m.id, ship_group: "partner", status: "pending", cod_amount: 104, shipping_amount: 0 },
  ];
  const ps = run({ orders: [m], parcels, waybills: [wb("1000000000019", m)], statuses: { "1000000000019": acc() }, confirmedAt: { [m.id]: NOW - 60 * H } });
  ok(has(ps, 9) && ps.find((p) => p.check === 9).who === "Деивид" && !has(ps, 8), "9: Коко's parcel left 50 h ago, Деивид's has none -> Деивид");
  parcels[0].shipped_at = iso(20);
  ok(!has(run({ orders: [m], parcels, statuses: {}, confirmedAt: { [m.id]: NOW - 60 * H } }), 9), "9: only 20 h since the first parcel -> wait");
}
// 10. still in За обаждане but accepted
{
  const o = order({ status: "new", created_at: iso(30), items: jewel, total: 109 });
  const ps = run({ orders: [o], waybills: [wb("1000000000020", o, { cod: 104, createdMs: NOW - 20 * H })], statuses: { "1000000000020": acc() } });
  ok(has(ps, 10) && ps.find((p) => p.check === 10).who === "Деивид", "10: new order, waybill accepted by phone -> flagged, Деивид calls");
  ok(!has(run({ orders: [o], waybills: [wb("1000000000020", o, { createdMs: NOW - 20 * H })], statuses: { "1000000000020": acc(false) } }), 10), "10: not accepted -> nothing");
}
// out of scope
{
  const c = order({ source_site: "chronobg", status: "cancelled", tracking_number: "1000000000021" });
  const ps = run({ orders: [c], waybills: [], statuses: {} });
  ok(ps.length === 0, "CHRONOBG orders are not looked at (own Econt account)");
}

console.log("notify rules:");
{
  const o = order({ status: "shipped", tracking_number: "1000000000030", shipped_at: iso(5) });
  const probs = (cod) => run({ orders: [o], waybills: [wb("1000000000030", o, { cod })], statuses: { "1000000000030": acc() } });
  const c = order({ status: "confirmed" });
  const p8 = run({ orders: [c], confirmedAt: { [c.id]: NOW - 50 * H } });
  let plan = planNotifications([...probs(90), ...p8], new Map(), NOW, false);
  ok(plan.urgent.length === 1 && plan.digest.length === 0, "urgent goes out at once; the rest waits for 09:00/18:00");
  plan = planNotifications([...probs(90), ...p8], new Map(), NOW, true);
  ok(plan.urgent.length === 1 && plan.digest.length === 1, "summary run: the rest goes out too");
  const sent = new Map([...plan.state].map(([k, s]) => [k, { ...s, lastSentMs: NOW }]));
  let p2 = planNotifications([...probs(90), ...p8], sent, NOW + H, true);
  ok(!p2.urgent.length && !p2.digest.length && p2.visible.length === 2, "same problem an hour later: not sent again, still listed");
  p2 = planNotifications([...probs(95), ...p8], sent, NOW + H, false);
  ok(p2.urgent.length === 1, "changed (COD 90 -> 95): sent again");
  p2 = planNotifications([...probs(90), ...p8], sent, NOW + 24 * H, true);
  ok(p2.urgent.length === 1 && p2.digest.length === 1, "still open 24 h later: sent again");
  const solved = new Map(sent); const k = probs(90)[0].key; solved.set(k, { ...solved.get(k), resolved: true });
  p2 = planNotifications([...probs(90), ...p8], solved, NOW + 30 * H, true);
  ok(!p2.urgent.length && p2.visible.length === 1, "„Решено“: hidden and silent");
  p2 = planNotifications([...probs(95), ...p8], solved, NOW + 30 * H, false);
  ok(p2.urgent.length === 1 && !p2.state.get(k).resolved, "„Решено“ but it changed: back again");
  p2 = planNotifications(p8, sent, NOW + H, false);
  ok(!p2.state.has(k), "a problem that went away is dropped from the state");
}

console.log("messages:");
{
  const o = order({ status: "shipped", tracking_number: "1000000000040", shipped_at: iso(5), name: "Иван <Петров>" });
  const ps = run({ orders: [o], waybills: [wb("1000000000040", o, { cod: 90 })], statuses: { "1000000000040": acc() } });
  const [m] = buildMessages(ps, [], "https://www.lorenzo-ricci.com");
  ok(m.includes("СПЕШНО") && m.includes(`orders?order=${o.order_ref}`) && m.includes("Отговаря: <b>Коко</b>") && m.includes("Иван &lt;Петров&gt;"), "message: order, customer (escaped), who, link");
  const many = Array.from({ length: 80 }, () => ps[0]);
  const msgs = buildMessages(many, [], "https://www.lorenzo-ricci.com", 3);
  ok(msgs.length === 3 && msgs.every((x) => x.length <= 4000) && /и още \d+/.test(msgs[2]), "80 problems: 3 messages under Telegram's limit + 'и още N' to the panel");
  ok(isDigestHour(Date.parse("2026-12-05T07:00:00Z")) && isDigestHour(Date.parse("2026-12-05T16:30:00Z")) && !isDigestHour(NOW), "09:00 and 18:00 Sofia are the summary runs (winter UTC+2)");
  ok(!inHours(Date.parse("2026-12-05T05:00:00Z")) && inHours(Date.parse("2026-12-05T06:00:00Z")) && inHours(Date.parse("2026-12-05T18:00:00Z")) && !inHours(Date.parse("2026-12-05T19:00:00Z")), "works 08:00-20:00 Sofia only");
}
console.log(`\n${n} passed`);
