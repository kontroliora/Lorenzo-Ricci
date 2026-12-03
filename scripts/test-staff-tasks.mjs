// npm run test:tasks - "Задачи за теб" (lib/staff-tasks.ts): active hours, the e-mail times, the escalation and "Направено".
// Pure: no database, no e-mail, no Telegram.
import assert from "node:assert";
import { isActive, activeMs, buildTasks, escalationDue, mailDue, deividMail, beforeEcontLines, sofia } from "../lib/staff-tasks.ts";
import { findProblems, labelErrorTask } from "../lib/shipment-guard.ts";

const H = 3_600_000;
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log("  ✓", m); };
// Sofia = UTC+2 in winter, UTC+3 in summer
const W = (s) => Date.parse(`${s}+02:00`);   // winter Sofia wall clock
const S = (s) => Date.parse(`${s}+03:00`);   // summer

console.log("active hours");
// 2026-12-07 = Monday, 12-12 = Saturday, 12-13 = Sunday
ok(isActive("Коко", W("2026-12-07T09:00:00")) && isActive("Коко", W("2026-12-07T18:59:00")), "Коко: Mon 09:00-19:00");
ok(!isActive("Коко", W("2026-12-07T08:59:00")) && !isActive("Коко", W("2026-12-07T19:00:00")), "Коко: not before 09:00 / from 19:00");
ok(isActive("Коко", W("2026-12-12T12:59:00")) && !isActive("Коко", W("2026-12-12T13:00:00")), "Коко: Saturday until 13:00");
ok(!isActive("Коко", W("2026-12-13T11:00:00")), "Коко: never on Sunday");
ok(isActive("Деивид", W("2026-12-13T08:00:00")) && isActive("Деивид", W("2026-12-13T23:59:00")), "Деивид: 08:00-24:00, Sunday too");
ok(!isActive("Деивид", W("2026-12-14T00:00:00")) && !isActive("Деивид", W("2026-12-14T07:59:00")), "Деивид: nothing 00:00-08:00");
ok(isActive("Деивид", S("2026-07-01T08:30:00")) && !isActive("Деивид", S("2026-07-01T07:30:00")), "summer time: still Sofia's 08:00");

console.log("active time counts only working hours");
ok(activeMs("Коко", W("2026-12-07T18:00:00"), W("2026-12-08T10:00:00")) === 2 * H, "Коко: Mon 18:00 -> Tue 10:00 = 2 h (19:00-09:00 does not count)");
ok(activeMs("Коко", W("2026-12-12T12:00:00"), W("2026-12-14T10:00:00")) === 2 * H, "Коко: Sat 12:00 -> Mon 10:00 = 2 h (Sat after 13:00 + Sunday do not count)");
ok(activeMs("Деивид", W("2026-12-07T22:00:00"), W("2026-12-08T09:00:00")) === 3 * H, "Деивид: 22:00 -> 09:00 next day = 3 h");
ok(activeMs("Деивид", W("2026-12-07T03:00:00"), W("2026-12-07T06:00:00")) === 0, "Деивид: the night = 0");
ok(activeMs("Коко", W("2026-12-07T09:00:00"), W("2026-12-14T09:00:00")) === (5 * 10 + 4) * H, "Коко: one full week = 5×10 h + Sat 4 h");
ok(activeMs("Деивид", Date.parse("2026-03-28T12:00:00Z"), Date.parse("2026-03-30T06:00:00Z")) === 27 * H, "Деивид: across the March clock change (Sat 14:00 -> Mon 09:00) = 10 + 16 + 1 h");

const entry = (key, task, firstSeenMs, extra = {}) => ({ key, firstSeenMs, resolved: false, problem: { orderId: 1, ref: "LR-X", customer: "Клиент", task }, ...extra });
const urgent = { person: "Коко", text: "Занеси пратката в Еконт.", urgent: true };
const normal = { person: "Деивид", text: "Потвърди поръчката.", urgent: false };

console.log("escalation");
{
  const t0 = W("2026-12-07T10:00:00");   // Monday
  const a = buildTasks([entry("7:1", urgent, t0)], new Map(), t0, t0);
  ok(a.tasks.length === 1 && a.tasks[0].status === "open" && a.state.get("7:1").createdMs === t0, "a new task starts its clock when first shown");
  const at = (ms) => buildTasks([entry("7:1", urgent, t0)], a.state, ms, ms).tasks[0];
  ok(!escalationDue(at(W("2026-12-07T13:59:00")), W("2026-12-07T13:59:00")), "urgent: not before 4 active hours");
  ok(escalationDue(at(W("2026-12-07T14:00:00")), W("2026-12-07T14:00:00")), "urgent: after 4 active hours -> to the group");
  const late = W("2026-12-07T18:30:00"), next = W("2026-12-08T10:00:00");
  const t1 = buildTasks([entry("7:1", urgent, W("2026-12-07T17:00:00"))], new Map(), late - 90 * 60_000, late - 90 * 60_000);
  ok(!escalationDue(buildTasks([entry("7:1", urgent, 0)], t1.state, next, next).tasks[0], W("2026-12-08T10:30:00")), "urgent shown 17:00 Mon: 2 h Mon + 1.5 h Tue = 3.5 h -> still waits");
  ok(escalationDue(buildTasks([entry("7:1", urgent, 0)], t1.state, next, next).tasks[0], W("2026-12-08T11:30:00")), "…and goes at 11:30 Tue (4 h)");
  ok(!escalationDue(at(W("2026-12-07T20:00:00")), W("2026-12-07T20:00:00")), "nothing is sent outside Коко's hours");
  const sent = { ...at(W("2026-12-07T15:00:00")) }; sent.state = { ...sent.state, escalatedDay: sofia(W("2026-12-07T15:00:00")).day };
  ok(!escalationDue(sent, W("2026-12-07T17:00:00")), "once a day per task");
  ok(escalationDue({ ...sent, state: { ...sent.state } }, W("2026-12-08T09:30:00")), "…again the next working day while still open");

  const d0 = W("2026-12-07T10:00:00");
  const b = buildTasks([entry("10:2", normal, d0)], new Map(), d0, d0);
  const day = (ms) => buildTasks([entry("10:2", normal, d0)], b.state, ms, ms).tasks[0];
  ok(!escalationDue(day(W("2026-12-08T09:00:00")), W("2026-12-08T09:00:00")), "normal: 24 active hours, not 24 wall hours (Деивид 14 h Mon + 1 h Tue)");
  ok(escalationDue(day(W("2026-12-08T18:00:00")), W("2026-12-08T18:00:00")), "normal: 14 h + 10 h = 24 active hours on Tue 18:00");
}

console.log("Направено");
{
  const t0 = W("2026-12-07T10:00:00");
  const first = buildTasks([entry("7:1", urgent, t0)], new Map(), t0, t0);
  const done = new Map([["7:1", { ...first.state.get("7:1"), doneAtMs: W("2026-12-07T11:00:00"), doneBy: "koko" }]]);
  const hidden = buildTasks([entry("7:1", urgent, t0)], done, W("2026-12-07T11:30:00"), W("2026-12-07T11:40:00"));
  ok(hidden.tasks[0].status === "done", "\"Направено\" hides it until the guard checks (guard ran < 1 h after the press)");
  ok(!escalationDue(hidden.tasks[0], W("2026-12-07T16:00:00")), "a task marked done is not escalated");
  ok(mailDue("Коко", hidden.tasks, W("2026-12-08T08:30:00"), null).length === 0, "…and not e-mailed");
  const back = buildTasks([entry("7:1", urgent, t0)], hidden.state, W("2026-12-07T13:00:00"), W("2026-12-07T13:05:00"));
  ok(back.tasks[0].status === "reopened" && back.state.get("7:1").reopenCount === 1 && !back.state.get("7:1").doneAtMs, "the guard still finds it 2 h later -> \"още не е оправено\"");
  ok(escalationDue(back.tasks[0], W("2026-12-07T13:05:00")), "done but not fixed -> to the group at once");
  const gone = buildTasks([], hidden.state, W("2026-12-07T13:00:00"), W("2026-12-07T13:05:00"));
  ok(gone.tasks.length === 0 && gone.state.size === 0, "fixed for real: the problem is gone, so is the task");
  const solved = buildTasks([entry("7:1", urgent, t0, { resolved: true })], new Map(), t0, t0);
  ok(solved.tasks.length === 0, "the owner's \"Решено\" removes it from them too");
  ok(buildTasks([entry("1:9", undefined, t0)], new Map(), t0, t0).tasks.length === 0, "a problem without a task (money, Meta, owner decisions) never reaches them");
}

console.log("e-mail times");
{
  const t0 = W("2026-12-07T07:00:00");
  const koko = buildTasks([entry("7:1", urgent, t0)], new Map(), t0, t0).tasks;
  ok(mailDue("Коко", koko, W("2026-12-08T08:29:00"), null).length === 0 && mailDue("Коко", koko, W("2026-12-08T08:30:00"), null).length === 1, "Коко: at 08:30");
  ok(mailDue("Коко", koko, W("2026-12-08T09:00:00"), sofia(W("2026-12-08T08:30:00")).day).length === 0, "Коко: one a day");
  ok(mailDue("Коко", koko, W("2026-12-13T08:30:00"), null).length === 0 && mailDue("Коко", koko, W("2026-12-12T08:30:00"), null).length === 1, "Коко: Saturday yes, Sunday no");
  ok(mailDue("Коко", [], W("2026-12-08T08:30:00"), null).length === 0, "no open task -> no e-mail");

  const dv = buildTasks([entry("10:2", normal, t0), entry("7:3", { ...urgent, person: "Деивид" }, t0)], new Map(), t0, t0).tasks;
  ok(mailDue("Деивид", dv, W("2026-12-13T07:59:00"), null).length === 0 && mailDue("Деивид", dv, W("2026-12-13T08:00:00"), null).length === 2, "Деивид: first at 08:00 with everything (Sunday too)");
  const mailed = dv.map((t) => ({ ...t, state: { ...t.state, lastMailedMs: W("2026-12-13T08:00:00") } }));
  const today = sofia(W("2026-12-13T08:00:00")).day;
  ok(mailDue("Деивид", mailed, W("2026-12-13T09:00:00"), today).length === 0, "Деивид: nothing again an hour later");
  ok(mailDue("Деивид", mailed, W("2026-12-13T12:00:00"), today).length === 0 && mailDue("Деивид", mailed, W("2026-12-13T20:00:00"), today).length === 0, "Деивид: no reminders for tasks already e-mailed");
  const fresh = [...mailed, ...buildTasks([entry("8:4", { ...urgent, person: "Деивид" }, W("2026-12-13T11:00:00")), entry("9:5", { ...normal, urgent: false }, W("2026-12-13T11:00:00"))], new Map(), W("2026-12-13T11:00:00"), W("2026-12-13T11:00:00")).tasks];
  const mid = deividMail(fresh, W("2026-12-13T11:30:00"), today);
  ok(mid.kind === "urgent" && mid.list.map((t) => t.key).join() === "8:4", "Деивид: a new URGENT task during the day -> its own e-mail (the new normal one waits for tomorrow 08:00)");
  const after = fresh.map((t) => (t.key === "8:4" ? { ...t, state: { ...t.state, lastMailedMs: W("2026-12-13T11:30:00") } } : t));
  ok(deividMail(after, W("2026-12-13T15:30:00"), today).kind === null, "Деивид: an urgent task is e-mailed once only");
  ok(deividMail(after, W("2026-12-14T08:00:00"), today).kind === "morning" && deividMail(after, W("2026-12-14T08:00:00"), today).list.length === 4, "Деивид: next morning 08:00 every open task again");
  ok(deividMail(after, W("2026-12-14T09:00:00"), sofia(W("2026-12-14T08:00:00")).day).kind === null, "Деивид: the morning e-mail only in the 08:00 hour, once");
  ok(mailDue("Деивид", mailed, W("2026-12-14T00:30:00"), today).length === 0, "Деивид: nothing after midnight");
}

console.log("guard -> task (who and what)");
{
  const NOW = W("2026-12-07T12:00:00");
  const iso = (hAgo) => new Date(NOW - hAgo * H).toISOString();
  const watch = [{ slug: "yachting-blue", name: "Yachting Blue", price: 74, quantity: 1 }];
  const o = { id: 7, order_ref: "LR-T7", name: "Клиент", phone: "0888000007", status: "shipped", created_at: iso(60), items: watch, total: 79, shipping_cost: 5,
    payment_method: "cod", payment_status: "unpaid", source_site: "lorenzo-ricci", tracking_number: "1000000000007", shipped_at: iso(30) };
  const run = (office) => findProblems({ now: NOW, orders: [o], parcels: [], confirmedAt: new Map(),
    waybills: [{ awb: "1000000000007", phone: o.phone, name: o.name, cod: 74, createdMs: NOW - 30 * H, statusText: "" }],
    statuses: new Map([["1000000000007", { accepted: false, finished: false, senderOffice: office, text: null }]]) }).find((p) => p.check === 7);
  const p = run("1164");
  ok(p?.task?.person === "Коко" && /^Занеси пратката в Еконт\. Товарителницата е от \d\d\.\d\d\.$/.test(p.task.text), "not handed over -> Коко: \"Занеси пратката в Еконт. Товарителницата е от DD.MM.\"");
  ok(run("8020") && !run("8020").task, "a waybill from office 8020 stays with the owner");
  const two = (st2) => findProblems({ now: NOW, orders: [{ ...o, status: "completed" }], parcels: [], confirmedAt: new Map(),
    waybills: [{ awb: "1000000000007", phone: o.phone, name: o.name, cod: 74, createdMs: NOW - 30 * H, statusText: "" }, { awb: "1000000000008", phone: o.phone, name: o.name, cod: 74, createdMs: NOW - 20 * H, statusText: "" }],
    statuses: new Map([["1000000000007", { accepted: true, finished: true, senderOffice: "1164", text: null }], ["1000000000008", { accepted: true, finished: false, senderOffice: "1164", text: null, ...st2 }]]) }).find((p) => p.check === 5);
  ok(/две пратки/.test(two({})?.task?.text ?? ""), "one delivered + a second at the office -> call the customer (could pay twice)");
  ok(two({ returned: true }) && !two({ returned: true }).task, "the second one is on its way back -> nothing for them");
  ok(/друг куриер/.test(labelErrorTask("Адресът е на офис/автомат на друг куриер (не на Еконт) (Спиди)")) && !/API|HTTP|null/.test(labelErrorTask("HTTP 500")), "label errors in plain words");
}

console.log("15:00 Преди Еконт");
{
  const row = (o) => ({ ref: "LR-A", name: "Клиент", phone: "0888", state: "none", number: null, printed: false, error: null, ...o });
  const l = beforeEcontLines([row({}), row({ ref: "LR-B", state: "created", number: "1055", printed: false }), row({ ref: "LR-C", state: "created", number: "1056", printed: true }), row({ ref: "LR-D", state: "error", error: "Офисът не е разпознат." })], []);
  ok(/Няма етикет/.test(l[0].what) && /не е принтиран/.test(l[1].what) && /не е дадена в Еконт/.test(l[2].what) && /не стана: Офисът/.test(l[3].what), "no label / not printed / not handed over / failed label");
  const t7 = buildTasks([entry("7:9", { ...urgent, person: "Деивид", text: "Занеси пратката в Еконт. Товарителницата е от 01.12." }, Date.now())], new Map(), Date.now(), Date.now()).tasks;
  ok(beforeEcontLines([], t7).length === 1 && beforeEcontLines([], t7)[0].what.startsWith("Занеси"), "+ waybills Econt has not taken");
  ok(beforeEcontLines([], buildTasks([entry("10:2", normal, Date.now())], new Map(), Date.now(), Date.now()).tasks).length === 0, "nothing to leave today -> empty (no e-mail)");
}

console.log("Непотърсени: call on day 3 and day 5");
{
  const NOW = W("2026-12-07T12:00:00");
  const o = { id: 8, order_ref: "LR-T8", name: "Клиент", phone: "0888000008", status: "shipped", created_at: new Date(NOW - 200 * H).toISOString(),
    items: [{ slug: "bracelet-noctis-gold", name: "Гривна Noctis Gold", price: 109, quantity: 1 }], total: 109, shipping_cost: 0,
    payment_method: "cod", payment_status: "unpaid", source_site: "lorenzo-ricci", tracking_number: "1000000000008", shipped_at: new Date(NOW - 150 * H).toISOString() };
  const at = (days, office = "4640", extra = {}) => findProblems({ now: NOW, orders: [o], parcels: [], confirmedAt: new Map(),
    waybills: [{ awb: "1000000000008", phone: o.phone, name: o.name, cod: 109, createdMs: NOW - 150 * H, statusText: "" }],
    statuses: new Map([["1000000000008", { accepted: true, finished: false, senderOffice: office, text: null,
      pickup: { delivered: false, returning: false, atFinalOffice: true, arrivedAtFinalOfficeMs: NOW - (days - 1) * 24 * H - H, officeName: "Еконт Пловдив Тракия", ...extra } }]]) }).find((p) => p.check === 12);
  ok(!at(2), "day 2 at the office: nothing yet");
  const d3 = at(3);
  ok(d3?.key === "12:1000000000008:3" && d3.task?.person === "Деивид" && !d3.task.urgent && d3.task.once && /^Звънни на клиента: пратката го чака в Еконт Пловдив Тракия от 3 дни/.test(d3.task.text), "day 3 -> Деивид: \"Звънни на клиента…\" (a call task)");
  const d5 = at(5);
  ok(d5?.key === "12:1000000000008:5" && d5.task?.urgent && /^Второ обаждане/.test(d5.task.text), "day 5 -> a second, urgent call (its own task)");
  ok(at(4)?.key === "12:1000000000008:3", "day 4 is still the first call");
  ok(at(5, "8020")?.task?.person === "Деивид", "sent from office 8020 -> still a call for whoever's product it is");
  ok(!at(6, "4640", { delivered: true }) && !at(6, "4640", { returning: true }), "collected or on its way back -> nothing");
  const t0 = NOW;
  const e = { key: d3.key, firstSeenMs: t0, resolved: false, problem: { orderId: 8, ref: "LR-T8", customer: "Клиент", task: d3.task } };
  const s0 = buildTasks([e], new Map(), t0, t0).state;
  const called = new Map([[d3.key, { ...s0.get(d3.key), doneAtMs: t0 + H }]]);
  ok(buildTasks([e], called, t0 + 5 * H, t0 + 5 * H).tasks[0].status === "done", "\"Направено\" on a call stays done (the customer may still take days)");
}

console.log(`\n${n} passed`);
