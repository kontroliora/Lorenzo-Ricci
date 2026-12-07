// npm run test:confirm - who gets the "Потвърдете поръчката си" e-mail (lib/confirm-request.ts), audit 02.12.2026.
// No database, no Resend: a fake Supabase client keeps ONE order row in memory and applies the real query filters to it, so the
// claim UPDATE is tested as the database would run it. Nothing is ever sent (no RESEND_API_KEY / dry-run only).
import assert from "node:assert/strict";
process.env.ORDER_CONFIRM_SECRET ||= "test-secret-only-for-this-script";
const { mayMail, sendConfirmRequest, NOT_CLAIMED, maskEmail } = await import("../lib/confirm-request.ts");

// ── a tiny PostgREST evaluator over one row ──
const val = (v) => (v === "null" ? null : v === "true" ? true : v === "false" ? false : v);
function makeDb(row, { beforeUpdate } = {}) {
  const log = [];
  const from = (table) => {
    const tests = []; let patch = null; let insert = null;
    const q = {
      select() { return q; }, eq(c, v) { tests.push((r) => r[c] === v); return q; },
      is(c, v) { tests.push((r) => (r[c] ?? null) === v); return q; }, in(c, a) { tests.push((r) => a.includes(r[c])); return q; },
      not(c, op, v) { assert.equal(op, "is"); tests.push((r) => (r[c] ?? null) !== v); return q; },
      or(s) { const parts = s.split(",").map((p) => p.split(".")); tests.push((r) => parts.some(([c, op, v]) => op === "is" ? (r[c] ?? null) === val(v) : r[c] === val(v))); return q; },
      update(p) { patch = p; return q; }, insert(p) { insert = p; return q; },
      maybeSingle() { return q.then((res) => res); },
      then(ok, bad) {
        let res;
        if (table !== "orders") { log.push({ table, insert }); res = { data: null, error: null }; }   // nothing else may be written
        else if (patch) { beforeUpdate?.(row); const hit = tests.every((t) => t(row)); if (hit) Object.assign(row, patch); res = { data: hit ? [{ id: row.id }] : [], error: null }; }
        else { const hit = tests.every((t) => t(row)); res = { data: q._single ? (hit ? { ...row } : null) : hit ? [{ id: row.id }] : [], error: null }; }
        return Promise.resolve(res).then(ok, bad);
      },
    };
    const ms = q.maybeSingle; q.maybeSingle = () => { q._single = true; return ms(); };
    return q;
  };
  return { db: { from }, log };
}

const base = {
  id: 1, order_ref: "LR-TEST0001", name: "Иван Петров", email: "ivan.test@example.com", phone: "0888123456", city: "София", address: "Офис",
  courier: "office", shipping_method: "econt_office", items: [], total: 109, status: "new", call_state: "no_answer", call_attempts: 1,
  excluded_from_stock: false, is_international: false, lang: "bg", payment_method: "cod", payment_status: "unpaid",
  confirm_email_sent_at: null, email_confirmed_at: null, source_site: "lorenzo-ricci", tracking_number: null, econt_shipment_number: null,
};
const o = (x = {}) => ({ ...base, ...x });

const cases = [
  ["a) не вдига (1), непотвърдена",                 o(),                                                          true],
  ["a) не вдига (2), непотвърдена",                 o({ call_attempts: 2 }),                                      true],
  ["b) после вдигна и потвърди",                    o({ status: "confirmed", call_state: "confirmed" }),          false],
  ["b) потвърдена, после пак натиснат Не вдига",     o({ status: "confirmed", call_state: "no_answer", call_attempts: 2 }), false],
  ["c) потвърдена ръчно без обаждане",              o({ status: "confirmed", call_state: "pending", call_attempts: 0 }), false],
  ["c) потвърдена по имейл",                        o({ email_confirmed_at: "2026-12-01T10:00:00Z" }),             false],
  ["d) отказана",                                   o({ status: "cancelled" }),                                   false],
  ["d) фалшива",                                    o({ excluded_from_stock: true }),                             false],
  ["e) изпратена",                                  o({ status: "shipped", tracking_number: "1080160000000" }),   false],
  ["e) има товарителница, статус още new",          o({ econt_shipment_number: "1051075250752" }),                false],
  ["f) вече пратен имейл за този опит",             o({ confirm_email_sent_at: "2026-12-01T10:00:00Z", last_attempt_at: "2026-12-01T09:59:00Z" }), false],
  ["f) пратен при опит 1, сега опит 2 (07.12)",     o({ call_attempts: 2, confirm_email_sent_at: "2026-12-01T10:00:00Z", last_attempt_at: "2026-12-01T13:00:00Z" }), true],
  ["f) 3-ти опит (07.12: и тогава)",                o({ call_attempts: 3, confirm_email_sent_at: "2026-12-01T13:00:00Z", last_attempt_at: "2026-12-02T15:00:00Z" }), true],
  ["f) 4-ти опит",                                  o({ call_attempts: 4, last_attempt_at: "2026-12-03T15:00:00Z" }), false],
  ["h) дамски бижута (Деивид) – същия сайт",        o({ items: [{ slug: "bracelet-verdis-gold", name: "Гривна Verdis", quantity: 1 }] }), true],
  ["h) chronobg",                                   o({ source_site: "chronobg" }),                               false],
  ["   румънска",                                   o({ lang: "ro" }),                                            false],
  ["   без имейл",                                  o({ email: "" }),                                             false],
];
for (const [label, row, want] of cases) { assert.equal(mayMail(row), want, label); console.log(`  ${label.padEnd(46)} ${want ? "СЕ праща" : "НЕ"}`); }

// g) race: the order is confirmed by phone AFTER the read and BEFORE the claim -> the claim matches 0 rows -> no e-mail.
process.env.RESEND_API_KEY = "re_dummy_never_used";
{
  const row = o({ id: 7 });
  const { db, log } = makeDb(row, { beforeUpdate: (r) => { r.status = "confirmed"; r.call_state = "confirmed"; } });
  const r = await sendConfirmRequest(db, 7);
  assert.deepEqual(r, { ok: false, reason: NOT_CLAIMED }, "race: confirmed meanwhile");
  assert.equal(row.confirm_email_sent_at, null); assert.equal(log.length, 0);
  console.log("  g) потвърдена между четенето и изпращането       НЕ (claim = 0 реда, Resend не се вика)");
}
// g2) a waybill appears in the same moment
{
  const row = o({ id: 8 });
  const { db } = makeDb(row, { beforeUpdate: (r) => { r.econt_shipment_number = "1051075255818"; } });
  assert.equal((await sendConfirmRequest(db, 8)).reason, NOT_CLAIMED, "race: waybill meanwhile");
  console.log("  g) товарителница в същия момент                   НЕ");
}
// f) two presses at once: the first claims, the second finds confirm_email_sent_at set.
{
  const row = o({ id: 9, confirm_email_sent_at: null });
  const { db } = makeDb(row, { beforeUpdate: (r) => { r.confirm_email_sent_at = "2026-12-02T10:00:00.000Z"; } });
  assert.equal((await sendConfirmRequest(db, 9)).reason, NOT_CLAIMED, "double press");
  console.log("  f) две натискания едновременно                    само едно (второто: claim = 0 реда)");
}
// dry run: checks the database rule too, claims nothing, logs the masked address.
delete process.env.RESEND_API_KEY; process.env.CONFIRM_REQUEST_DRY_RUN = "1";
{
  const row = o({ id: 10 });
  const { db, log } = makeDb(row);
  assert.deepEqual(await sendConfirmRequest(db, 10), { ok: false, reason: "dry-run" });
  assert.equal(row.confirm_email_sent_at, null, "dry-run marks nothing");
  assert.deepEqual(log, [], "no other table is written");
  const done = o({ id: 11, status: "confirmed" });
  assert.notEqual((await sendConfirmRequest(makeDb(done).db, 11)).reason, "dry-run");
  console.log("  dry-run                                           логва „би пратил“, нищо не маркира, нищо не праща, не пише в друга таблица");
}
assert.equal(maskEmail("ab@x.bg"), "ab***@x.bg");
console.log("OK");
