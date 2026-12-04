// The label gate (owner 04.12.2026, rule 3): runs before EVERY build (package.json "prebuild"). If any label test fails, the build
// stops and nothing is deployed. Tests: every payload combination (test:payload), addresses + Преглед/Тест (test:address), payer
// (test:payer), the shipment guard (test:guard).
import { spawnSync } from "node:child_process";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
if (!process.features?.typescript) {
  console.error(`[label-gate] СТОП: Node ${process.version} не може да пусне тестовете на товарителниците (нужен е Node с TypeScript). Build-ът спира.`);
  process.exit(1);
}
const tests = ["test-econt-payload.mjs", "test-econt-address.mjs", "test-econt-payer.mjs", "test-shipment-guard.mjs", "test-label-check.mjs"];
for (const t of tests) {
  const r = spawnSync(process.execPath, ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--import", "./scripts/ts-ext-hook.mjs", `scripts/${t}`], { cwd: root, encoding: "utf8" });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim();
  if (r.status !== 0) {
    console.error(`[label-gate] СТОП: ${t} не мина. Нищо не се качва.\n${out.slice(-3000)}`);
    process.exit(1);
  }
  console.log(`[label-gate] ${t}: ${out.split("\n").pop()}`);
}
console.log("[label-gate] всички тестове на товарителниците минаха");
