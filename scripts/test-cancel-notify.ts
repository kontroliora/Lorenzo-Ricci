// ON-DEMAND live test of the cancel notice (lib/partner/cancel-notify.ts). Run by hand only, never on a schedule:
//   npx tsx --env-file=.env.local scripts/test-cancel-notify.ts you@example.com
// Sends TWO e-mails, to the address given (never to the partner). Writes 3 test orders (TEST-CANCEL-*) to the database, checks, then
// deletes them and their bell rows. Results are printed here.
import { supabaseAdmin } from "../lib/supabase-admin";
import { notifyOrderCancelled } from "../lib/partner/cancel-notify";
import { createEcontLabel } from "../lib/econt-shipping";
import { COLLECTION_PIECES } from "../lib/new-collection";
import { ensureShipments } from "../lib/shipments";

const to = process.argv[2];
if (!to || !to.includes("@")) { console.error("usage: ... test-cancel-notify.ts <test e-mail>"); process.exit(1); }
const sb = supabaseAdmin();
const stamp = Date.now().toString(36).toUpperCase();
const ok = (name: string, pass: boolean, extra = "") => { console.log(`${pass ? "PASS" : "FAIL"}  ${name}${extra ? `  (${extra})` : ""}`); if (!pass) process.exitCode = 1; };
const base = { phone: "0888000000", city: "София", post_code: "1000", address: "TEST - не изпращай", courier: "econt", shipping_cost: 0,
  payment_method: "cod", payment_status: "pending", status: "confirmed", email: to, excluded_from_stock: true };

async function main() {
  const jewel = { ...base, order_ref: `TEST-CANCEL-J${stamp}`, name: "ТЕСТ Отказ Бижу", items: [{ slug: COLLECTION_PIECES[0].slug, name: "test", price: 109, quantity: 1 }], subtotal: 109, total: 109 };
  const watch = { ...base, order_ref: `TEST-CANCEL-W${stamp}`, name: "ТЕСТ Отказ Часовник", items: [{ slug: "yachting-black", name: "Yachting Black", price: 189, quantity: 1 }], subtotal: 189, total: 189 };
  const mixed = { ...base, order_ref: `TEST-CANCEL-M${stamp}`, name: "ТЕСТ Отказ Смесена", items: [...watch.items, ...jewel.items], subtotal: 298, total: 303, shipping_cost: 5 };
  const ins = await sb.from("orders").insert([jewel, watch, mixed]).select("*");
  if (ins.error) throw new Error(`insert: ${ins.error.message}`);
  const id = (ref: string) => Number(ins.data!.find((r) => r.order_ref === ref)!.id);
  const jId = id(jewel.order_ref), wId = id(watch.order_ref), mId = id(mixed.order_ref);
  try {
    await sb.from("orders").update({ status: "cancelled", cancel_category: "refused", cancel_reason: "ТЕСТ" }).in("id", [jId, wId]);
    const r1 = await notifyOrderCancelled(jId, "sodolos3@gmail.com", { to: [to] });
    ok("jewellery order: e-mail sent", r1 === "sent", r1);
    const bell = await sb.from("partner_notifications").select("id, partner_email, title").eq("order_id", jId);
    ok("jewellery order: bell row for the partner", (bell.data?.length ?? 0) > 0, bell.error?.message ?? bell.data?.map((b) => b.partner_email).join(", "));
    const r2 = await notifyOrderCancelled(jId, "sodolos3@gmail.com", { to: [to] });
    ok("second cancel press: no second e-mail", r2 === "already", r2);
    const rw = await notifyOrderCancelled(wId, "sodolos3@gmail.com", { to: [to] });
    ok("watch-only order: nothing to the partner", rw === "not-his", rw);
    const bellW = await sb.from("partner_notifications").select("id").eq("order_id", wId);
    ok("watch-only order: no bell row", (bellW.data?.length ?? 0) === 0);
    const label = await createEcontLabel(sb, jId);
    ok("cancelled order: Econt label refused", !label.ok, label.ok ? "LABEL CREATED!" : label.error);

    // mixed order: 2 parcels. Коко's parcel cancelled alone -> nothing to Деивид; then the whole order -> his parcel only
    const parts = await ensureShipments(sb, ins.data!.find((r) => r.order_ref === mixed.order_ref) as never);
    ok("mixed order: 2 parcels", parts.length === 2, parts.map((p) => `${p.ship_group} ${p.cod_amount}`).join(" / "));
    const koko = parts.find((p) => p.ship_group === "fulfillment")!;
    await sb.from("order_shipments").update({ status: "cancelled" }).eq("id", koko.id);
    const rk = await notifyOrderCancelled(mId, "sodolos3@gmail.com", { to: [to] });
    ok("mixed, Коко's parcel cancelled alone: nothing to Деивид", rk === "not-cancelled", rk);
    await sb.from("orders").update({ status: "cancelled", cancel_category: "refused", cancel_reason: "ТЕСТ смесена" }).eq("id", mId);
    await sb.from("order_shipments").update({ status: "cancelled" }).eq("order_id", mId).eq("status", "pending");
    const rm = await notifyOrderCancelled(mId, "sodolos3@gmail.com", { to: [to] });
    ok("mixed, whole order cancelled: e-mail (his parcel only)", rm === "sent", rm);
    const bellM = await sb.from("partner_notifications").select("id").eq("order_id", mId);
    ok("mixed: bell row", (bellM.data?.length ?? 0) > 0);
  } finally {
    await sb.from("partner_notifications").delete().in("order_id", [jId, wId, mId]);
    const del = await sb.from("orders").delete().in("id", [jId, wId, mId]);   // order_shipments: ON DELETE CASCADE
    console.log(del.error ? `cleanup: could not delete the test orders (${del.error.message}) - they stay cancelled + marked fake` : "cleanup: test orders and bell rows deleted");
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
