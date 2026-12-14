// Theme choice must never throw when Safari blocks localStorage (SecurityError), and must still work when storage works.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readTheme, writeTheme } from "../lib/theme-storage.ts";

const throwing = { getItem() { throw new Error("SecurityError: The operation is insecure."); }, setItem() { throw new Error("SecurityError: The operation is insecure."); } };
Object.defineProperty(globalThis, "localStorage", { value: throwing, configurable: true, writable: true });
assert.equal(readTheme(), null);
assert.doesNotThrow(() => writeTheme("dark"));

// A getter that throws (Safari throws on the property access itself)
Object.defineProperty(globalThis, "localStorage", { get() { throw new Error("SecurityError"); }, configurable: true });
assert.equal(readTheme(), null);
assert.doesNotThrow(() => writeTheme("light"));

const mem = new Map();
Object.defineProperty(globalThis, "localStorage", { value: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) }, configurable: true, writable: true });
assert.equal(readTheme(), null);
writeTheme("dark");
assert.equal(readTheme(), "dark");
writeTheme("light");
assert.equal(readTheme(), "light");

// The components must not touch localStorage directly any more.
for (const f of ["components/ui/ThemeProvider.tsx", "components/ui/ThemeToggle.tsx"]) {
  assert.ok(!/localStorage/.test(readFileSync(new URL(`../${f}`, import.meta.url), "utf8")), `${f} uses localStorage directly`);
}
console.log("theme-storage: OK");
