// npm run test:no-test-office - an "Еконт Точка" without "Тест" (LR-PGTWVJ3Z, 28.12.2026): Econt refuses the label, and the panel must
// offer another office instead of a bare "Опитай пак" that can never work. Pure: no Econt, no database.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { plainError } from "../lib/ship-today.ts";
import { labelErrorTask } from "../lib/shipment-guard.ts";

const REAL = "Еконт: Можете да отбележите само услуга Преглед за пратка до Еконт Точка София Дружба - Книжна борса. В тази точка не се предлага тестване на стоката от получател.";
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };

const e = plainError(REAL);
ok(e.officePick && e.officeRequired, "the office list is offered, and 'Опитай пак' waits for another office");
ok(/Звънни на клиента/.test(e.text) && /друг офис/.test(e.text), "plain text: call the customer, pick another office");
ok(/друг офис/.test(labelErrorTask(REAL)) && !/не е разпознат/.test(labelErrorTask(REAL)), "the task does not say the office is unknown");

// unchanged neighbours
ok(/Еконтомат не позволява/.test(plainError("Еконт не позволява „Преглед“ и „Тест“ за този адрес (Еконтомат): товарителница не се прави.").text), "Еконтомат keeps its own text");
ok(plainError("Товарителница без „Преглед“ и „Тест“: не се създава.").officePick === false, "our own hard stop offers no office");
ok(/не е разпознат/.test(labelErrorTask("Офисът не е разпознат")), "unknown office keeps its task");

const box = readFileSync(new URL("../app/lr-panel-v8m3q/orders/ParcelsBox.tsx", import.meta.url), "utf8");
ok(/const officePick = .*NO_TEST_OFFICE\.test\(err\)/.test(box), "the order card offers the office list too");
console.log(`test-no-test-office: ${n} checks OK`);
