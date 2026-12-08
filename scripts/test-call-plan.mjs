// npm run test:callplan (TZ=Asia/Bangkok: the rules must use Sofia time, not the machine's)
// "За обаждане" (owner 08.12.2026, lib/call-plan.ts + lib/confirm-calls.ts): 3 attempts, one a day, 09-19, no Sunday; colours, order,
// the notification lists. Sofia = UTC+2 in December. 2026-12-05 = Saturday, 12-06 = Sunday, 12-07 = Monday, 12-08 = Tuesday.
import assert from "node:assert/strict";
const { callPlan, compareCalls, firstCallDay, nextWorkDay, pressedToday, attemptLines, dueTodayAt } = await import("../lib/call-plan.ts");
const { slotsNow, listFor, escalationText } = await import("../lib/confirm-calls.ts");
const T = (s) => Date.parse(s);
const S = (sofia) => T(sofia.replace(" ", "T") + ":00+02:00");   // "2026-12-07 10:00" Sofia

// ── day 0 of an order ──
assert.equal(firstCallDay(S("2026-12-07 10:00")), "2026-12-07", "Monday 10:00 → the same day");
assert.equal(firstCallDay(S("2026-12-07 08:00")), "2026-12-07", "before 09:00 → the same day");
assert.equal(firstCallDay(S("2026-12-07 19:05")), "2026-12-08", "after 19:00 → the next day");
assert.equal(firstCallDay(S("2026-12-05 20:00")), "2026-12-07", "Saturday evening → Monday");
assert.equal(firstCallDay(S("2026-12-06 11:00")), "2026-12-07", "Sunday → Monday");
assert.equal(nextWorkDay("2026-12-05"), "2026-12-07", "after Saturday comes Monday");
console.log("  ден 0: до 19:00 същия ден, след 19:00 / неделя → следващия работен ден");

// ── colours over the three days ──
const c = "2026-12-07T08:00:00Z";                   // Monday 10:00 Sofia
let p = callPlan(0, c, [], S("2026-12-07 10:05"));
assert.equal(p.color, "new"); assert.match(p.label, /^Нова · звънни днес \(0\/3\)$/);
p = callPlan(0, c, [], S("2026-12-08 09:00"));
assert.equal(p.color, "red", "not called on day 0 → red next day"); assert.match(p.label, /^Пропуснато обаждане от вчера \(0\/3\)$/);

const t1 = "2026-12-07T09:00:00Z";                  // Mon 11:00 Sofia
p = callPlan(1, c, [t1], S("2026-12-07 15:00"));
assert.equal(p.color, "grey"); assert.equal(p.calledToday, true); assert.match(p.label, /^Звъннато днес \(1\/3\) · следващо утре$/);
p = callPlan(1, c, [t1], S("2026-12-08 00:30"));
assert.equal(p.color, "yellow", "after midnight Sofia the next day is due"); assert.match(p.label, /^Звънни днес \(1\/3\)$/);
p = callPlan(1, c, [t1], S("2026-12-09 09:00"));
assert.equal(p.color, "red"); assert.match(p.label, /^Пропуснато обаждане от вчера \(1\/3\)$/);
p = callPlan(1, c, [t1], S("2026-12-10 09:00"));
assert.match(p.label, /^Пропуснато обаждане от 08\.12 \(1\/3\)$/);

const t2 = "2026-12-08T14:00:00Z";                  // Tue 16:00
p = callPlan(2, c, [t1, t2], S("2026-12-09 10:00"));
assert.equal(p.color, "yellow"); assert.match(p.label, /^Звънни днес \(2\/3\) · последен опит$/);

const t3 = "2026-12-09T08:30:00Z";
p = callPlan(3, c, [t1, t2, t3], S("2026-12-09 10:31"));
assert.equal(p.color, "decide"); assert.equal(p.refuse, true); assert.equal(p.red, false, "no automatic refusal, no red");
assert.equal(p.label, "3/3 опита · реши: Отказва или звънни пак");
assert.equal(callPlan(3, c, [t1, t2, t3], S("2026-12-20 10:00")).color, "decide", "3/3 stays until someone decides");
console.log("  ново → сиво (звъннато днес) → жълто (днес) → червено (пропуснато) · 3/3 = реши, без автоматичен отказ");

// ── Sunday moves the schedule ──
const sat = "2026-12-05T10:00:00Z";                 // Sat 12:00
p = callPlan(1, "2026-12-05T08:00:00Z", [sat], S("2026-12-06 12:00"));
assert.equal(p.color, "grey", "Sunday: not missed, not due"); assert.match(p.label, /следващо утре/);
assert.equal(callPlan(1, "2026-12-05T08:00:00Z", [sat], S("2026-12-07 09:00")).color, "yellow", "Monday: due");
assert.match(callPlan(1, "2026-12-05T08:00:00Z", [sat], S("2026-12-05 15:00")).label, /следващо в понеделник/);
// a new order on Saturday evening: no red on Sunday
assert.equal(callPlan(0, "2026-12-05T19:00:00Z", [], S("2026-12-06 12:00")).color, "new");
assert.match(callPlan(0, "2026-12-05T19:00:00Z", [], S("2026-12-06 12:00")).label, /първо обаждане утре/);
console.log("  неделя: без обаждания, графикът се мести с ден");

// ── one counter: label, badge and button all read attemptsOf (history of presses, never fewer than call_attempts) ──
const { attemptsOf } = await import("../lib/call-plan.ts");
assert.equal(attemptsOf(0, ["2026-12-05T09:00:00Z"]), 1);
assert.equal(attemptsOf(2, ["2026-12-05T09:00:00Z"]), 2);
assert.equal(attemptsOf(null, [null, "", "x"]), 0);
assert.equal(callPlan(0, c, [t1], S("2026-12-08 10:00")).attempts, 1, "a press in the history counts even if call_attempts says 0");
assert.match(callPlan(0, c, [t1], S("2026-12-08 10:00")).label, /\(1\/3\)/);
console.log("  един брояч: етикет, значка и бутон от историята на „Не вдига“");

// ── last_attempt_at stands in for missing times (old rows) ──
assert.equal(callPlan(2, c, [t1], S("2026-12-08 18:00"), t2).color, "grey");
assert.equal(pressedToday([t1], t2, S("2026-12-08 23:59")), true);
assert.equal(pressedToday([t1], t2, S("2026-12-09 00:00")), false, "a new Sofia day");
console.log("  last_attempt_at замества липсващите часове; нов ден в полунощ София");

// ── the order of "За обаждане": red, yellow, 3/3, new (newest on top), grey ──
const now = S("2026-12-09 11:00");
const mk = (id, att, created, times) => ({ id, plan: callPlan(att, created, times, now), createdMs: T(created) });
const rows = [
  mk("grey", 2, "2026-12-07T08:00:00Z", [t1, "2026-12-09T07:00:00Z"]),
  mk("newOld", 0, "2026-12-09T07:00:00Z", []),
  mk("newNew", 0, "2026-12-09T08:30:00Z", []),
  mk("decide", 3, "2026-12-07T08:00:00Z", [t1, t2, t3]),
  mk("yellow", 1, "2026-12-08T08:00:00Z", ["2026-12-08T09:00:00Z"]),
  mk("red", 1, "2026-12-07T08:00:00Z", [t1]),
];
assert.deepEqual(rows.sort(compareCalls).map((r) => r.id), ["red", "yellow", "decide", "newNew", "newOld", "grey"]);
console.log("  подредба: червени, жълти, 3/3, нови (най-новите горе), сиви");

// ── history: every attempt with day and time ──
assert.deepEqual(attemptLines([t2, t1]).map((s) => s.replace(/\s+/g, " ")), ["опит 1: пн 07.12 · 11:00", "опит 2: вт 08.12 · 16:00"]);
console.log("  история: опит n: ден дд.мм · чч:мм");
// owner 08.12.2026 (LR-FW7A8B34): 2 attempts, the 2nd today -> "Звъннато днес (2/3) · последен опит утре", neutral, never "опит 3/3"
{ const c = "2026-12-04T17:04:00Z"; const q = callPlan(2, c, ["2026-12-07T09:00:00Z", "2026-12-08T14:21:00Z"], S("2026-12-08 16:30"));
  assert.equal(q.attempts, 2); assert.equal(q.color, "grey"); assert.equal(q.red, false);
  assert.equal(q.label, "Звъннато днес (2/3) · последен опит утре"); assert.doesNotMatch(q.label, /3\/3/); }

// ── notifications ──
const slot = (s) => slotsNow(S(s)).map((x) => `${x.person}-${x.slot}`);
assert.deepEqual(slot("2026-12-08 08:10"), ["Деивид-morning"]);
assert.deepEqual(slot("2026-12-08 08:40"), ["Деивид-morning", "Коко-morning"]);
assert.deepEqual(slot("2026-12-08 16:00"), ["Деивид-missed", "Коко-missed"]);
assert.deepEqual(slot("2026-12-05 16:00"), ["Деивид-missed"], "Saturday: Коко works 09-13, no 16:00 e-mail");
assert.deepEqual(slot("2026-12-08 18:30"), ["all-escalate"]);
assert.deepEqual(slot("2026-12-06 08:10"), [], "Sunday: nothing");
assert.deepEqual(slot("2026-12-08 12:00"), []);
const calls = [
  { person: "Коко", orderId: 1, ref: "LR-1", name: "А", phone: null, createdMs: 1, plan: callPlan(1, c, [t1], now) },                         // red
  { person: "Коко", orderId: 2, ref: "LR-2", name: "Б", phone: null, createdMs: 2, plan: callPlan(0, "2026-12-09T07:00:00Z", [], now) },    // new today
  { person: "Деивид", orderId: 3, ref: "LR-3", name: "В", phone: null, createdMs: 3, plan: callPlan(1, c, ["2026-12-08T09:00:00Z"], now) }, // yellow
  { person: "Деивид", orderId: 4, ref: "LR-4", name: "Г", phone: null, createdMs: 4, plan: callPlan(2, c, [t1, "2026-12-09T07:00:00Z"], now) }, // grey
];
assert.deepEqual(listFor(calls, "Коко", "morning", now).map((x) => x.ref), ["LR-1", "LR-2"], "morning: every call of the day");
assert.deepEqual(listFor(calls, "Коко", "missed", now).map((x) => x.ref), ["LR-1"], "16:00: only yellow / red");
assert.deepEqual(listFor(calls, "Деивид", "missed", now).map((x) => x.ref), ["LR-3"], "grey (called today) is not missed");
assert.ok(dueTodayAt(calls[1].plan, now) && !dueTodayAt(calls[3].plan, now));
const tg = escalationText(calls, now);
assert.match(tg, /Пропуснати обаждания: Коко 1, Деивид 1/); assert.match(tg, /LR-1/); assert.doesNotMatch(tg, /LR-4|LR-2/);
assert.equal(escalationText([calls[3]], now), null, "nobody missed anything: no Telegram");
console.log("  известия: сутрин всички за деня · 16:00 жълти/червени · 18:00 Telegram „Коко N, Деивид N“ · неделя нищо");

// ── owner's history: the exact second + who pressed (Коко / Деивид keep attemptLines, no seconds) ──
const { noAnswerOwnerLines, secWhen } = await import("../lib/admin-names.ts");
assert.equal(secWhen("2026-12-08T12:32:07.400Z"), "08.12 14:32:07");
const lg = [
  { old_status: "не вдига", new_status: "опит #1", changed_by_email: "protatatos@gmail.com", changed_at: "2026-12-07T09:00:00.600Z" },
  { old_status: "коментар", new_status: "x", changed_by_email: "dejvidvisev99@gmail.com", changed_at: "2026-12-08T14:00:00Z" },
  { old_status: "не вдига", new_status: "опит #2", changed_by_email: "dejvidvisev99@gmail.com", changed_at: "2026-12-08T14:00:01Z" },
];
assert.deepEqual(noAnswerOwnerLines([t2, t1, "2026-12-09T08:30:05Z"], lg),
  ["Не вдига · Коко · 07.12 11:00:00", "Не вдига · Деивид · 08.12 16:00:00", "Не вдига · — · 09.12 10:30:05"]);
console.log("  owner история: „Не вдига · Коко · 08.12 14:32:07“ (секунди + кой); персоналът без секунди");

console.log("test:callplan OK");
