// The call schedule of the instruction on /lr-panel-v8m3q/orders (owner 07.12.2026, lib/call-plan.ts).
import assert from "node:assert/strict";
const { callPlan, nextDayAt, CALL_FIRST_RED_MIN } = await import("../lib/call-plan.ts");
const T = (s) => Date.parse(s);
const c = "2026-12-07T08:00:00Z";   // 10:00 Sofia
// 0 attempts: due at once, red after 30 min
assert.equal(callPlan(0, c, [], T("2026-12-07T08:29:00Z")).red, false);
assert.equal(callPlan(0, c, [], T(c) + (CALL_FIRST_RED_MIN + 1) * 60_000).red, true);
// 1 attempt at 08:10Z: next 11:10Z, red after
const t1 = "2026-12-07T08:10:00Z";
assert.equal(callPlan(1, c, [t1], T("2026-12-07T11:09:00Z")).red, false);
assert.equal(callPlan(1, c, [t1], T("2026-12-07T11:10:00Z")).red, true);
assert.equal(callPlan(1, c, [t1], T("2026-12-07T11:09:00Z")).nextAt, T("2026-12-07T11:10:00Z"));
// 2 attempts: red from 10:00 Sofia next day (08:00Z in winter), also when the 2nd is late in the evening
const t2 = "2026-12-07T20:30:00Z";   // 22:30 Sofia
assert.equal(callPlan(2, c, [t1, t2], T("2026-12-08T07:59:00Z")).red, false);
assert.equal(callPlan(2, c, [t1, t2], T("2026-12-08T08:00:00Z")).red, true);
// 2nd at 23:30 Sofia (21:30Z) = still the same Sofia day; at 00:30 Sofia (22:30Z) = next Sofia day -> red the day after
assert.equal(nextDayAt(T("2026-12-07T22:30:00Z")), T("2026-12-09T08:00:00Z"));
// summer time: 10:00 Sofia = 07:00Z
assert.equal(nextDayAt(T("2026-07-01T09:00:00Z")), T("2026-07-02T07:00:00Z"));
// missing times: last_attempt_at stands in
assert.equal(callPlan(1, c, [], T("2026-12-07T11:10:00Z"), t1).red, true);
// 3 attempts: red + refuse until "Отказана"
const p3 = callPlan(3, c, [t1, t2, "2026-12-08T13:00:00Z"], T("2026-12-08T13:01:00Z"));
assert.equal(p3.red, true); assert.equal(p3.refuse, true); assert.equal(p3.nextAt, null);
console.log("test:callplan OK");
