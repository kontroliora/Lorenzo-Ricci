// npm run test:refused - "Отказана остава Отказана" (owner, 04.12.2026).
// Bug: Деивид refused orders ("✕ Отказва" + reason) and the next day they were still in "За обаждане". The database never moved a refused
// order back: the refusal never arrived, because the panel reloaded itself for a new build between the taps (VersionWatch).
//  1. the reload rule, on a simulated timeline (a refusal while a new build goes live; +1 min; +1 h);
//  2. every place in the code that writes orders.status can never write it over a refused ("cancelled") order;
//  3. the cards and the "За изпълнение" parcels mark an open action, so the reload waits.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { mayAutoReload, QUIET_MS } from "../lib/auto-reload.ts";

// ── 1. Simulated timeline ────────────────────────────────────────────────────────────────────────────────────────────────────────
// Деивид: tap "✕ Отказва" at 0 s, then "ДА" at 6 s (one question since 04.12 evening, no reason); the cancel is sent and answered at 7 s.
// A new build goes live at 1 s. The watcher tries to reload every 5 s. The order's status lives in `db`.
function simulate({ buildAt, taps, answerAt, until, tickMs = 5_000, tapsAfter = [] }) {
  let lastInput = -Infinity, newer = false, reloadedAt = null, pickerOpen = false, inFlight = false;
  const db = { status: "new" };
  const events = [
    ...taps.map((t, i) => ({ t, kind: "tap", step: i })),
    ...tapsAfter.map((t) => ({ t, kind: "tap", step: -1 })),
    { t: buildAt, kind: "build" },
    { t: answerAt, kind: "answer" },
  ].sort((a, b) => a.t - b.t);
  for (let now = 0; now <= until && reloadedAt === null; now += 250) {
    for (const e of events.filter((x) => x.t === now)) {
      if (e.kind === "build") newer = true;
      if (e.kind === "tap") {
        lastInput = now;
        if (e.step === 0) pickerOpen = true;                                // the reason picker opens
        if (e.step === taps.length - 1) { pickerOpen = false; inFlight = true; }   // the reason is tapped: the cancel is on its way
      }
      if (e.kind === "answer" && inFlight) { db.status = "cancelled"; inFlight = false; }
    }
    if (now % tickMs === 0 && newer && mayAutoReload({ formOpen: pickerOpen || inFlight, lastInputMs: lastInput, nowMs: now })) {
      reloadedAt = now;
      if (inFlight) inFlight = false;                                       // a reload aborts the request: the refusal would be lost
    }
  }
  return { db, reloadedAt };
}

{
  const r = simulate({ buildAt: 1_000, taps: [0, 3_000, 6_000], answerAt: 7_000, until: 60_000 });
  assert.equal(r.db.status, "cancelled", "the refusal must reach the database although a new build went live mid-way");
  assert.ok(r.reloadedAt !== null && r.reloadedAt >= 6_000 + QUIET_MS, `the reload waits ${QUIET_MS / 1000} s after the last tap (was ${r.reloadedAt})`);
}
{ // a slow phone: the server answers 20 s later - still no reload while the cancel is on its way
  const r = simulate({ buildAt: 1_000, taps: [0, 3_000, 6_000], answerAt: 26_000, until: 90_000 });
  assert.equal(r.db.status, "cancelled");
}
{ // he keeps working: one tap every 10 s for 5 minutes -> no reload during the work at all
  const work = Array.from({ length: 30 }, (_, i) => 10_000 + i * 10_000);
  const r = simulate({ buildAt: 1_000, taps: [0, 3_000, 6_000], answerAt: 7_000, until: 400_000, tapsAfter: work });
  assert.equal(r.db.status, "cancelled");
  assert.ok(r.reloadedAt >= work[work.length - 1] + QUIET_MS);
}
{ // +1 min and +1 h (simulated): the refused order is still refused, the page did reload once in quiet time
  for (const until of [60_000, 3_600_000]) {
    const r = simulate({ buildAt: 1_000, taps: [0, 3_000, 6_000], answerAt: 7_000, until });
    assert.equal(r.db.status, "cancelled", `still "Отказана" after ${until / 60_000} min`);
  }
}
// the bare rule
assert.equal(mayAutoReload({ formOpen: true, lastInputMs: 0, nowMs: 10 * QUIET_MS }), false, "never while something is open");
assert.equal(mayAutoReload({ formOpen: false, lastInputMs: 0, nowMs: QUIET_MS - 1 }), false, "never right after a tap");
assert.equal(mayAutoReload({ formOpen: false, lastInputMs: 0, nowMs: QUIET_MS }), true);

// The watcher really uses the rule and never reloads from a tap.
const vw = fs.readFileSync("components/admin/VersionWatch.tsx", "utf8");
assert.match(vw, /mayAutoReload\(/);
const reloads = vw.split("window.location.reload()").length - 1;
assert.equal(reloads, 2, "two reloads only: the quiet-time one and the person's own button in the red bar");
assert.doesNotMatch(vw, /onClick[^\n]*reload\(\)[^\n]*\n[^\n]*pointerdown/);
assert.match(vw, /\[data-form-open\]/);

// ── 2. No code path writes a status over a refused order ──────────────────────────────────────────────────────────────────────
// Every `.from("orders").update(...)` in app/ lib/ components/: a literal status other than "cancelled" needs a status condition
// in the same statement (.eq("status", X) / .in("status", [...]) without "cancelled" / .neq("status", "cancelled")).
// An update with a variable patch must be one of the reviewed ones below (a new one fails the test: look at it, then add it).
const REVIEWED_VARIABLE_PATCHES = {
  "app/lr-panel-v8m3q/orders/actions.ts": 5,   // patchOrder (.neq cancelled when it moves the status), cancelOrder / cancelPaidCardOrder / cancelOrders (patch = cancelled), complaint (no status)
  "app/lr-panel-v8m3q/orders/edit-actions.ts": 1,   // customer data only (no status key)
  "lib/payment-orders.ts": 1,                  // markOrderPaid: only a pending_payment row
  "lib/auto-confirm.ts": 1,                    // setState: the Nekorekten result + auto_confirm_* only, never a status (audit 07.12.2026)
  "lib/stripe-reconcile.ts": 2,                // payment fields only
};
const files = [];
const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (/\.(ts|tsx|mjs)$/.test(f)) files.push(p); } };
["app", "lib", "components"].forEach(walk);
const variableCount = {};
const problems = [];
for (const f of files) {
  const src = fs.readFileSync(f, "utf8");
  const re = /from\("orders"\)\s*\.update\(/g;
  let m;
  while ((m = re.exec(src))) {
    const stmt = src.slice(m.index, src.indexOf(";", m.index)).replace(/\s+/g, " ");
    const arg = stmt.slice(stmt.indexOf(".update(") + 8);
    if (!arg.startsWith("{")) { variableCount[f] = (variableCount[f] ?? 0) + 1; continue; }
    const lit = arg.slice(0, arg.indexOf("})") + 1);
    const st = lit.match(/(?:^|[{,\s])status: "([a-z_]+)"/);
    if (!st || st[1] === "cancelled") continue;
    const guarded = /\.neq\("status", "cancelled"\)/.test(stmt)
      || (/\.eq\("status", "([a-z_]+)"\)/.test(stmt) && stmt.match(/\.eq\("status", "([a-z_]+)"\)/)[1] !== "cancelled")
      || (/\.in\("status", \[[^\]]*\]\)/.test(stmt) && !/\.in\("status", \[[^\]]*"cancelled"/.test(stmt));
    if (!guarded) problems.push(`${f}: ${stmt.slice(0, 160)}`);
  }
}
assert.deepEqual(problems, [], "status writes without a guard against a refused order:\n" + problems.join("\n"));
assert.deepEqual(variableCount, REVIEWED_VARIABLE_PATCHES, "an orders.update(<variable>) was added or removed: review it for refused orders");
// patchOrder really guards; confirm (one and many) refuses a refused order
const act = fs.readFileSync("app/lr-panel-v8m3q/orders/actions.ts", "utf8");
assert.match(act, /if \(movesStatus\) q = q\.neq\("status", "cancelled"\)/);
assert.match(act, /export async function confirmOrder[\s\S]{0,600}cancelledBlock\(before\)/);
assert.match(act, /export async function confirmOrders[\s\S]{0,600}cancelledBlock\(before\)/);

// ── 3. An open action keeps the page from reloading ───────────────────────────────────────────────────────────────────────────
assert.match(fs.readFileSync("app/lr-panel-v8m3q/orders/OrderCard.tsx", "utf8"), /data-form-open=\{busyHere \? "1" : undefined\}/);
assert.match(fs.readFileSync("app/lr-panel-v8m3q/orders/OrderCard.tsx", "utf8"), /const busyHere = pending \|\| cancelStep !== "closed"/);
assert.match(fs.readFileSync("app/lr-panel-v8m3q/orders/GroupedOrderCard.tsx", "utf8"), /data-form-open=\{pending \|\| cancelStep !== "closed"/);
assert.match(fs.readFileSync("components/ship/ShipToday.tsx", "utf8"), /data-form-open=\{cancelStep !== "closed"/);
assert.match(fs.readFileSync("components/ship/ShipToday.tsx", "utf8"), /<main data-form-open=\{busy \?/);

// ── 4. The health check is wired in ──
assert.match(fs.readFileSync("lib/health.ts", "utf8"), /safe\("cancelled_stay", \(\) => checkCancelledStay\(sb\)\)/);

console.log("test:refused OK - refusal survives a new build mid-way, +1 min, +1 h; no status write lands on a refused order");

// ── 5. Отказ = one question "Сигурни ли сте?" ДА / НЕ, no reason (owner, 04.12.2026 evening) ──
for (const f of ["app/lr-panel-v8m3q/orders/OrderCard.tsx", "app/lr-panel-v8m3q/orders/GroupedOrderCard.tsx", "components/ship/ShipToday.tsx"]) {
  const src = fs.readFileSync(f, "utf8");
  assert.match(src, /Сигурни ли сте, че отказвате/, f);
  assert.match(src, />ДА</, f);
  assert.match(src, />НЕ</, f);
  for (const gone of ["Отказа по телефон", "Причина за отказ", "Опиши причината", "Защо отказа клиентът"]) assert.ok(!src.includes(gone), `${f}: "${gone}" is gone`);
}
console.log("test:refused OK - refusal asks only ДА / НЕ");
