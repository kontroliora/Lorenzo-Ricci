// npm run test:orderflow (audit 07.12.2026): one label per parcel on a double "Потвърди", one attempt per "Не вдига" double click,
// the signed self-confirm link. Plain in-memory rows, no database, no Econt.
import assert from "node:assert/strict";
const { claimLabel } = await import("../lib/label-claim.ts");
const { noAnswerOnce, NO_ANSWER_DOUBLE_MS } = await import("../lib/no-answer.ts");

// a tiny stand-in for supabase-js: filters eq / in-list `or` on ONE row, update returns the rows it changed
function db(row) {
  const from = () => {
    const tests = []; let patch = null, single = false;
    const q = {
      select() { return q; }, update(p) { patch = p; return q; },
      eq(k, v) { tests.push((r) => r[k] === v); return q; },
      or(expr) {   // only the forms the code uses: status in (...) [, and(status = pending, updated_at < x)]
        const inList = /econt_label_status\.in\.\(([^)]*)\)/.exec(expr)?.[1]?.split(",") ?? [];
        const stale = /updated_at\.lt\.([^)]*)\)/.exec(expr)?.[1];
        tests.push((r) => inList.includes(r.econt_label_status) || (!!stale && r.econt_label_status === "pending" && r.updated_at < stale));
        return q;
      },
      maybeSingle() { single = true; return q; },
      then(ok, bad) {
        const hit = tests.every((t) => t(row));
        let res;
        if (patch) { if (hit) Object.assign(row, patch); res = { data: hit ? [{ id: row.id }] : [], error: null }; }
        else res = { data: single ? (hit ? { ...row } : null) : hit ? [{ ...row }] : [], error: null };
        return Promise.resolve(res).then(ok, bad);
      },
    };
    return q;
  };
  return { from };
}

// ── Потвърди twice / two people: one claim, the other waits; a parcel with a label answers "already" (the 23 returned orders) ──
{
  const row = { id: 1, status: "pending", econt_label_status: "none", updated_at: "2026-12-07T10:00:00Z" };
  const sb = db(row);
  const [a, b] = await Promise.all([claimLabel(sb, 1, { staleMs: 120_000 }), claimLabel(sb, 1, { staleMs: 120_000 })]);
  assert.deepEqual([a.kind, b.kind].sort(), ["busy", "claimed"], "double Потвърди: exactly one claim");
  Object.assign(row, { econt_label_status: "created", econt_shipment_number: "1055324238409", econt_label_pdf_url: "x" });
  assert.equal((await claimLabel(sb, 1, { staleMs: 120_000 })).kind, "already", "existing label is reused, never a second one");
  row.status = "cancelled"; row.econt_label_status = "none";
  assert.equal((await claimLabel(sb, 1, { staleMs: 120_000 })).kind, "changed", "cancelled parcel: no label");
  console.log("  Потвърди ×2 → една товарителница; съществуваща → същата; отказана пратка → нищо");
}

// ── Не вдига: double click = one attempt ──
{
  const row = { id: 2, call_attempts: 0, call_attempt_times: [], last_attempt_at: null, status: "new" };
  const sb = db(row);
  const t0 = Date.parse("2026-12-07T10:00:00Z");
  const [a, b] = await Promise.all([noAnswerOnce(sb, 2, 0, t0), noAnswerOnce(sb, 2, 0, t0)]);
  assert.equal([a, b].filter((x) => x.counted).length, 1, "double click with the same shown count: one attempt");
  assert.equal(row.call_attempts, 1); assert.equal(row.call_attempt_times.length, 1); assert.equal(row.call_state, "no_answer");
  assert.equal(a.attempts ?? b.attempts, 1, "the first press reports attempt 1 (the confirm e-mail goes only then)");
  // owner 08.12.2026: ONE "Не вдига" a Sofia day, checked on the server whatever the screen showed
  const again = await noAnswerOnce(sb, 2, 1, t0 + 3 * 3_600_000);
  assert.deepEqual([again.counted, again.reason], [false, "today"], "a second press the same day is refused");
  assert.equal(row.call_attempts, 1, "and not counted");
  assert.equal((await noAnswerOnce(sb, 2, null, t0 + 5 * 3_600_000)).reason, "today", "an old screen (no count) too");
  const t1 = Date.parse("2026-12-07T22:00:00Z");   // 00:00 Sofia, the next day
  const next = await noAnswerOnce(sb, 2, 1, t1);
  assert.deepEqual([next.counted, next.attempts], [true, 2], "the next Sofia day counts");
  assert.equal(row.call_attempt_times.length, 2);
  // an old screen (no count): a press within NO_ANSWER_DOUBLE_MS is the same press
  assert.equal((await noAnswerOnce(sb, 2, null, t1 + NO_ANSWER_DOUBLE_MS - 1)).counted, false);
  assert.equal((await noAnswerOnce(sb, 2, null, t1 + 2 * 86_400_000)).counted, true, "two days later: attempt 3");
  assert.equal(row.call_attempts, 3);
  console.log("  Не вдига ×2 → един опит; второ натискане същия ден → отказано и не се брои; на другия ден → брои се");
}

// ── one counter (owner 08.12.2026): the history of presses wins over a stale call_attempts; the answer is never silent ──
{
  const row = { id: 3, call_attempts: 0, call_attempt_times: ["2026-12-05T09:00:00Z"], last_attempt_at: "2026-12-05T09:00:00Z", status: "new" };
  const sb = db(row);
  const r = await noAnswerOnce(sb, 3, 1, Date.parse("2026-12-08T09:40:00Z"));
  assert.deepEqual([r.counted, r.attempts], [true, 2], "counted from the history: attempt 2, not 1");
  assert.equal(row.call_attempts, 2); assert.equal(row.call_attempt_times.length, 2);
  const again = await noAnswerOnce(sb, 3, 1, Date.parse("2026-12-08T09:41:00Z"));
  assert.deepEqual([again.counted, again.reason, again.attempts], [false, "today", 2], "a stale screen the same day: 'today', with the real count");
  console.log("  един брояч: от историята на натисканията; стар екран същия ден → „Следващ опит утре“, не мълчи");
}

// ── the self-confirm link: signed, not guessable, expires, test flag ──
{
  process.env.ORDER_CONFIRM_SECRET = "test-secret-only-for-this-script";
  const { confirmToken, verifyConfirmToken, CONFIRM_LINK_DAYS } = await import("../lib/order-confirm-token.ts");
  const now = Date.parse("2026-12-07T10:00:00Z");
  const t = confirmToken(2040, { now });
  const v = verifyConfirmToken(t, now + 1000);
  assert.ok(v.ok && v.claim.orderId === 2040 && !v.claim.test);
  const [payload, sig] = t.split(".");
  const forged = Buffer.from(JSON.stringify({ o: 2041, e: now + 9e9 })).toString("base64url");
  assert.equal(verifyConfirmToken(`${forged}.${sig}`, now).ok, false, "another order id with the old signature");
  assert.equal(verifyConfirmToken(`${payload}.${sig.slice(0, -2)}AA`, now).ok, false, "changed signature");
  assert.equal(verifyConfirmToken(`${payload}`, now).ok, false, "no signature");
  assert.deepEqual(verifyConfirmToken(t, now + CONFIRM_LINK_DAYS * 86_400_000 + 1), { ok: false, reason: "expired", orderId: 2040 });
  process.env.ORDER_CONFIRM_SECRET = "another-secret";
  assert.equal(verifyConfirmToken(t, now).ok, false, "signed with another secret");
  process.env.ORDER_CONFIRM_SECRET = ""; process.env.CRON_SECRET = "";
  assert.equal(confirmToken(1, { now }), null, "no secret: no link (fails closed)");
  console.log("  линк за самопотвърждение: подписан, не се подправя, изтича след 7 дни, без секрет няма линк");
}
console.log("test:orderflow OK");
