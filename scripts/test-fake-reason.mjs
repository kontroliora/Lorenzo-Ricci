// npm run test:fake - "Маркирай като фалшива / тестова" (owner, 03.12.2026): owner only, a reason is required and shown in the history.
// Pure rules (lib/fake-reason.ts) + the source of the server action and the card (no database).
import assert from "node:assert/strict";
import fs from "node:fs";
import { FAKE_REASONS, fakeReasonText, fakeLogStatus, isFakeMarkRow, fakeReasonOf, collapseFakeTwin } from "../lib/fake-reason.ts";
import { actionText } from "../lib/admin-names.ts";

// the four reasons, in the owner's order
assert.deepEqual(FAKE_REASONS.map((r) => r.label), ["Дубликат", "Тест", "Грешен телефон", "Друга"]);

// a reason is required; "Друга" needs words; the others may carry a note
assert.equal(fakeReasonText("", "").ok, false);
assert.equal(fakeReasonText("whatever", "").ok, false);
assert.equal(fakeReasonText("other", "").ok, false);
assert.equal(fakeReasonText("other", "  a ").ok, false);
assert.deepEqual(fakeReasonText("duplicate", ""), { ok: true, text: "Дубликат" });
assert.deepEqual(fakeReasonText("duplicate", " на LR-ABC12345 "), { ok: true, text: "Дубликат (на LR-ABC12345)" });
assert.deepEqual(fakeReasonText("wrong_phone", ""), { ok: true, text: "Грешен телефон" });
assert.deepEqual(fakeReasonText("other", "клиентът се шегува"), { ok: true, text: "клиентът се шегува" });
assert.equal(fakeReasonText("test", "x".repeat(500)).text.length <= 200 + 10, true);

// history: the reason row is a fake mark, reads well, and hides the trigger's plain twin written in the same moment
const t0 = "2026-12-03T10:00:00.000Z", t1 = "2026-12-03T10:00:01.200Z";
const plain = { old_status: "маркиране", new_status: "фалшива/тестова", changed_by_email: "sodolos3@gmail.com", changed_at: t0 };
const why = { old_status: "маркиране", new_status: fakeLogStatus("Тест"), changed_by_email: "sodolos3@gmail.com", changed_at: t1 };
assert.equal(isFakeMarkRow(plain), true);
assert.equal(isFakeMarkRow(why), true);
assert.equal(isFakeMarkRow({ old_status: "маркиране", new_status: "върната в реални" }), false);
assert.equal(fakeReasonOf(why), "Тест");
assert.equal(fakeReasonOf(plain), null);
assert.equal(actionText(why), "Маркирана: фалшива/тестова · причина: Тест");
assert.deepEqual(collapseFakeTwin([plain, why]), [why]);
// an old mark (no reason row) stays as it was; a later restore is untouched
const restore = { old_status: "маркиране", new_status: "върната в реални", changed_by_email: null, changed_at: "2026-12-03T11:00:00Z" };
assert.deepEqual(collapseFakeTwin([plain, restore]), [plain, restore]);
// a plain mark far from the reason row (an older mark) is kept
const older = { ...plain, changed_at: "2026-11-27T20:40:00Z" };
assert.deepEqual(collapseFakeTwin([older, plain, why]), [older, why]);

// the server action: owner only, reason checked before anything is written
const actions = fs.readFileSync(new URL("../app/lr-panel-v8m3q/orders/actions.ts", import.meta.url), "utf8");
const fn = actions.slice(actions.indexOf("export async function setFake("), actions.indexOf("export async function restoreFake("));
assert.match(fn, /role !== "owner"\) return "Само собственикът/);
assert.ok(fn.indexOf('role !== "owner"') < fn.indexOf(".update("), "owner check before the write");
assert.ok(fn.indexOf("fakeReasonText(") < fn.indexOf(".update("), "reason check before the write");
assert.match(fn, /fakeLogStatus\(r\.text\)/);
// the card: the link only for the owner, no direct mark without a reason
const card = fs.readFileSync(new URL("../app/lr-panel-v8m3q/orders/OrderCard.tsx", import.meta.url), "utf8");
assert.match(card, /const fakeLink = role !== "owner" \? null/);
assert.doesNotMatch(card, /setFake\(order\.id, true\)/);
assert.match(card, /setFake\(order\.id, fakeReason, fakeNote\)/);

console.log("fake-reason: all checks passed");
