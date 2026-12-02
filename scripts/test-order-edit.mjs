// npm run test:edit - "✎ Редактирай данни" (owner, 02.12.2026). Pure: no Econt, no database.
import assert from "node:assert";
import { normalizePhoneBg, cleanEdit, editPatch, historyRow, parcelEditPlan, OFFICE_METHOD, ADDRESS_METHOD } from "../lib/order-edit.ts";
import { actionText } from "../lib/admin-names.ts";

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; };

// ── phone ──
for (const raw of ["0888123456", "088 812 3456", "+359888123456", "00359888123456", "359888123456", "+359 (88) 812-34-56", "+359 0888123456"]) {
  ok(normalizePhoneBg(raw)?.startsWith("+359"), `BG phone accepted: ${raw}`);
}
eq(normalizePhoneBg("0888 123 456"), "+359888123456", "0888 -> +359888");
eq(normalizePhoneBg("032 612 345"), null, "9-digit number refused (checkout rule: 0 + 9 digits)");
for (const raw of ["", "0888", "08881234567", "+40712345678", "+4915112345678", "0188123456", "abc0888123456", "888123456", "359+888123456"]) {
  eq(normalizePhoneBg(raw), null, `refused: ${raw}`);
}

// ── validation ──
const base = { name: "Иван Иванов", phone: "0888123456", email: "", notes: "", delivery: null };
ok("error" in cleanEdit({ ...base, name: " " }), "empty name refused");
ok("error" in cleanEdit({ ...base, phone: "+40712345678" }), "foreign phone refused");
ok("error" in cleanEdit({ ...base, email: "ivan@" }), "bad e-mail refused");
eq(cleanEdit({ ...base, email: " Ivan@Abv.BG " }).email, "ivan@abv.bg", "e-mail trimmed + lower case");
ok("error" in cleanEdit({ ...base, delivery: { kind: "address", city: "София", address: "" } }), "address needs a street");
ok("error" in cleanEdit({ ...base, delivery: { kind: "address", city: "София", address: "ул. Витоша 1", post_code: "10" } }), "post code 4 digits");
ok("error" in cleanEdit({ ...base, delivery: { kind: "office", code: "" } }), "office needs a code");

// ── patch + history ──
const before = { name: "Иван Иванов", phone: "0888123456", email: "ivan@abv.bg", notes: null, city: "София", address: "Офис на Еконт: София Център (код 1000)", post_code: null, courier: "econt", shipping_method: OFFICE_METHOD, econt_office_code: "1000" };
const same = editPatch(before, cleanEdit({ ...base, email: "ivan@abv.bg" }), true, null);
eq(same.changes.map((c) => c.field), ["phone"], "only the phone format changes (0888 -> +359)");
eq(same.patch, { phone: "+359888123456" }, "patch = phone only");
const noteOnly = editPatch({ ...before, phone: "+359888123456" }, cleanEdit({ ...base, email: "ivan@abv.bg", notes: "звънни след 18" }), true, null);
eq(noteOnly.changes.map((c) => [c.field, c.label_affecting]), [["notes", false]], "a note never touches the waybill");
const office = { code: "4640", label: "Офис на Еконт: Ракитово (код 4640), ул. X", city: "Ракитово" };
const moved = editPatch(before, cleanEdit({ ...base, email: "ivan@abv.bg", delivery: { kind: "office", code: "4640" } }), true, office);
eq(moved.patch.econt_office_code, "4640", "new office code");
eq(moved.patch.address, office.label, "address = office label");
eq(moved.patch.city, "Ракитово", "city follows the office");
ok(moved.changes.some((c) => c.field === "delivery" && c.label_affecting), "delivery change affects the label");
const sameOffice = editPatch(before, cleanEdit({ ...base, email: "ivan@abv.bg", delivery: { kind: "office", code: "1000" } }), true, { code: "1000", label: before.address, city: "София" });
ok(!sameOffice.changes.some((c) => c.field === "delivery"), "same office = no delivery change");
const home = editPatch(before, cleanEdit({ ...base, email: "ivan@abv.bg", delivery: { kind: "address", city: "Пловдив", address: "ул. Главна 5", post_code: "4000" } }), true, null);
eq([home.patch.courier, home.patch.econt_office_code, home.patch.shipping_method, home.patch.post_code], ["home", null, ADDRESS_METHOD, "4000"], "office -> address");
const chron = editPatch({ ...before, shipping_method: "CHRONOBG офис" }, cleanEdit({ ...base, email: "ivan@abv.bg", delivery: { kind: "office", code: "4640" } }), true, office, { chronobg: true });
ok(!("shipping_method" in chron.patch), "CHRONOBG keeps its own shipping_method");
const row = historyRow(same.changes[0]);
eq(row, { old_status: "редакция · телефон", new_status: "0888123456 → +359888123456" }, "history row old → new");
eq(actionText(row), "Редакция телефон: 0888123456 → +359888123456", "history text on the card");
const emailCleared = editPatch(before, cleanEdit({ ...base }), true, null);
ok(emailCleared.changes.some((c) => c.field === "email" && c.to === "—"), "cleared e-mail shows —");

// ── what happens to each waybill ──
const p = (x) => ({ id: 1, status: "pending", econt_label_status: "none", ...x });
eq(parcelEditPlan(p({}), false), "keep", "no waybill: just save");
eq(parcelEditPlan(p({ econt_label_status: "error" }), false), "keep", "label error: just save (next try uses the new data)");
eq(parcelEditPlan(p({ econt_label_status: "created", econt_shipment_number: "1055" }), false), "relabel", "not accepted: annul + make again");
eq(parcelEditPlan(p({ econt_label_status: "created", econt_shipment_number: "1055" }), true), "in_econt", "accepted: refused");
eq(parcelEditPlan(p({ econt_label_status: "created", econt_shipment_number: "1055" }), null), "unknown", "Econt silent: nothing changed");
eq(parcelEditPlan(p({ econt_label_status: "pending" }), false), "busy", "being created: wait");
eq(parcelEditPlan(p({ status: "shipped", econt_label_status: "created", econt_shipment_number: "1055" }), false), "in_econt", "shipped parcel: refused");
eq(parcelEditPlan(p({ tracking_number: "1055" }), false), "in_econt", "tracking number: refused");
eq(parcelEditPlan(p({ status: "cancelled", econt_label_status: "created", econt_shipment_number: "1055" }), null), "keep", "cancelled parcel: ignored");

console.log(`test:edit OK (${n} checks)`);
