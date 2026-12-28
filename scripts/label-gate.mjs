// The label gate (owner 04.12.2026, rule 3): runs before EVERY build (package.json "prebuild"). If any label test fails, the build
// stops and nothing is deployed. Tests: every payload combination (test:payload), addresses + Преглед/Тест (test:address), payer
// (test:payer), the shipment guard (test:guard).
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Node 22.6-22.17 (Vercel's 22.x may be one) runs .ts only with the flag; Node 23.6+ / 22.18+ without it. Never a way around the tests:
// if they cannot run, the build stops.
const tsFlag = process.features?.typescript ? [] : ["--experimental-strip-types"];
console.log(`[label-gate] Node ${process.version}${tsFlag.length ? " (с --experimental-strip-types)" : ""}`);
const tests = ["test-econt-payload.mjs", "test-econt-address.mjs", "test-econt-payer.mjs", "test-shipment-guard.mjs", "test-label-check.mjs", "test-label-contents.mjs"];
for (const t of tests) {
  const r = spawnSync(process.execPath, [...tsFlag, "--no-warnings", "--import", "./scripts/ts-ext-hook.mjs", `scripts/${t}`], { cwd: root, encoding: "utf8" });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim();
  if (r.status !== 0 || r.error) {
    console.error(`[label-gate] СТОП: ${t} не мина (Node ${process.version}). Нищо не се качва.\n${r.error ? String(r.error) : ""}\n${out.slice(-3000)}`);
    process.exit(1);
  }
  console.log(`[label-gate] ${t}: ${out.split("\n").pop()}`);
}
console.log("[label-gate] всички тестове на товарителниците минаха");
