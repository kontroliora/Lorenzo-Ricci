// npm run test:stock-line (owner 22.12.2026): the product page shows only the real available number, never an invented one.
import assert from "node:assert/strict";
import fs from "node:fs";
import { retireLine, RETIRE_COUNT_MAX } from "../lib/promo-phases.ts";

assert.equal(retireLine(null), null, "unknown = say nothing");
assert.equal(retireLine(0), null, "sold out has its own box");
assert.equal(retireLine(1), "Остава последният брой");
assert.equal(retireLine(3), "Остават последни 3 бр.");
assert.equal(retireLine(RETIRE_COUNT_MAX), `Остават последни ${RETIRE_COUNT_MAX} бр.`);
assert.equal(retireLine(RETIRE_COUNT_MAX + 1), null);
assert.equal(RETIRE_COUNT_MAX, 5); assert.equal(retireLine(6), null); assert.equal(retireLine(20), null); assert.equal(retireLine(50), null); // owner 30.12.2026

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
for (const f of ["components/product/ProductInfo.tsx", "components/ro/product/RoProductInfo.tsx"]) {
  assert.doesNotMatch(read(f), /Math\.random|viewerCount|jewel-urgency/, `${f}: no invented numbers`);
}
assert.ok(!fs.existsSync(new URL("../lib/jewel-urgency.ts", import.meta.url)));
console.log("stock-line: всички проверки минаха");
