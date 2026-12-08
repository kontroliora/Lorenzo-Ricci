// npm run test:pickup - the "Непотърсени" call schedule (owner 08.12.2026, lib/pickup-calls.ts). Sofia days, run under Bangkok.
import assert from "node:assert/strict";
const { pickupPlan, callHistoryText } = await import("../lib/pickup-calls.ts");
const S = (d, h = 12) => Date.parse(`${d}T${String(h - 2).padStart(2, "0")}:00:00Z`);   // Sofia (UTC+2 in winter) wall clock
const arrived = S("2026-12-01", 10);   // day 1 = 01.12
const call = (d, outcome, extra = {}) => ({ at: new Date(S(d, 11)).toISOString(), by: "Деивид", outcome, ...extra });

// day 2: nothing due yet; day 3: 0/2 today; overdue on day 4 still "today"
let p = pickupPlan(arrived, null, S("2026-12-02"));
assert.equal(p.day, 2); assert.equal(p.dueToday, false); assert.equal(p.nextDay, "2026-12-03");
p = pickupPlan(arrived, null, S("2026-12-03"));
assert.equal(p.day, 3); assert.equal(p.dueToday, true); assert.equal(p.label, "Обаждане 0/2 · днес"); assert.equal(p.urgent, false);
assert.equal(pickupPlan(arrived, null, S("2026-12-04")).dueToday, true);
// call 1 (не вдига) on day 3 -> 1/2, next on day 5 (05.12)
let log = { calls: [call("2026-12-03", "no_answer")] };
p = pickupPlan(arrived, log, S("2026-12-03", 15));
assert.equal(p.counted, 1); assert.equal(p.dueToday, false); assert.equal(p.label, "1/2 · следващо на 05.12");
p = pickupPlan(arrived, log, S("2026-12-05"));
assert.equal(p.urgent, true); assert.equal(p.dueToday, true); assert.equal(p.label, "Обаждане 1/2 · днес");
// call 2 on day 5 -> 2/2, last chance on day 7
log = { calls: [...log.calls, call("2026-12-05", "other", { note: "зает" })] };
assert.equal(pickupPlan(arrived, log, S("2026-12-06")).label, "2/2 · следващо на 07.12");
p = pickupPlan(arrived, log, S("2026-12-07"));
assert.equal(p.lastChance, true); assert.equal(p.label, "Последен шанс: връща се утре");
log = { calls: [...log.calls, call("2026-12-07", "no_answer")] };
p = pickupPlan(arrived, log, S("2026-12-07", 16));
assert.equal(p.nextDay, null); assert.equal(p.label, "2/2 · направено");

// promise: "ще я вземе на 06.12" on day 3 -> no call until 07.12 (the day after), day 5 skipped
log = { calls: [call("2026-12-03", "will_take", { takeDay: "2026-12-06" })] };
p = pickupPlan(arrived, log, S("2026-12-05"));
assert.equal(p.dueToday, false); assert.equal(p.promiseDay, "2026-12-06"); assert.equal(p.nextDay, "2026-12-07");
assert.equal(pickupPlan(arrived, log, S("2026-12-07")).dueToday, true);
// promise after both calls: no last chance while the promise is ahead; the day after it if still not taken
log = { calls: [call("2026-12-03", "no_answer"), call("2026-12-05", "will_take", { takeDay: "2026-12-08" })] };
assert.equal(pickupPlan(arrived, log, S("2026-12-07")).dueToday, false);
p = pickupPlan(arrived, log, S("2026-12-09"));
assert.equal(p.dueToday, true); assert.equal(p.lastChance, true);
// refused: no more calls
log = { calls: [call("2026-12-03", "refuses")] };
p = pickupPlan(arrived, log, S("2026-12-05"));
assert.equal(p.refused, true); assert.equal(p.dueToday, false); assert.equal(p.label, "Клиентът отказва");
// a parcel taken by the customer is simply no longer passed in (pickupInfoOf = null): nothing to test here but the absence
// history line
assert.equal(callHistoryText(1, "Деивид", S("2026-12-03", 14), { outcome: "will_take", takeDay: "2026-12-04" }), "Звъннах (1/2) · Деивид · 14:00 · Ще я вземе утре");
assert.equal(callHistoryText(2, "Коко", S("2026-12-05", 9), { outcome: "no_answer" }), "Звъннах (2/2) · Коко · 09:00 · Не вдига");
// Sofia midnight: arrived 23:30 Sofia on 01.12 (21:30Z) -> day 3 is 03.12, not 02.12
assert.equal(pickupPlan(Date.parse("2026-12-01T21:30:00Z"), null, Date.parse("2026-12-02T22:30:00Z")).day, 3);
console.log("test:pickup OK");
