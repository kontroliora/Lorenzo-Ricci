// ON-DEMAND live test of Коко's new-order e-mail (lib/koko-notify.ts) next to Деивид's (lib/partner/email.ts). Run by hand only:
//   npx tsx --env-file=.env.local scripts/test-koko-notify.ts delivered@resend.dev
// Every e-mail goes to the address given (never to Коко or Деивид). Writes 4 TEST-KOKO-* orders (status 'cancelled', so no panel
// list picks them up), runs both notifiers, then deletes them. Optional 2nd arg: a folder to save Коко's e-mail HTML into.
import { writeFileSync } from "node:fs";
import { supabaseAdmin } from "../lib/supabase-admin";
import { notifyKoko, kokoGets, kokoSubject, buildKokoEmail } from "../lib/koko-notify";
import { notifyPartnerOnce } from "../lib/partner/email";
import { partnerView } from "../lib/partner/orders";
import { COLLECTION_PIECES } from "../lib/new-collection";

const to = process.argv[2];
const outDir = process.argv[3];
if (!to || !to.includes("@")) { console.error("usage: ... test-koko-notify.ts <test e-mail> [html folder]"); process.exit(1); }
const sb = supabaseAdmin();
const stamp = Date.now().toString(36).toUpperCase();
const ok = (name: string, pass: boolean, extra = "") => { console.log(`${pass ? "PASS" : "FAIL"}  ${name}${extra ? `  (${extra})` : ""}`); if (!pass) process.exitCode = 1; };

const jewel = { slug: COLLECTION_PIECES[0].slug, name: "Колие", sku: COLLECTION_PIECES[0].sku, price: 109, quantity: 1 };
const watch = { slug: "yachting-black", name: "Yachting Black", sku: "YB", price: 189, quantity: 1 };
const gift = { slug: "cardholder-black", name: "Кардхолдър (подарък)", sku: "GIFT", price: 0, quantity: 1, gift: true };
const base = { phone: "0888 000 000", city: "София", post_code: "1000", address: "Еконт офис София Център", courier: "econt", shipping_method: "econt_office",
  shipping_cost: 5, payment_method: "cod", payment_status: "pending", status: "cancelled", email: null, excluded_from_stock: false, name: "ТЕСТ Коко" };
const cases = [
  { key: "watch", koko: true, deivid: false, row: { ...base, order_ref: `TEST-KOKO-W${stamp}`, items: [watch, gift], subtotal: 189, total: 194 } },
  { key: "jewellery", koko: false, deivid: true, row: { ...base, order_ref: `TEST-KOKO-J${stamp}`, items: [jewel], subtotal: 109, total: 114 } },
  { key: "mixed", koko: true, deivid: true, row: { ...base, order_ref: `TEST-KOKO-M${stamp}`, items: [watch, jewel], subtotal: 298, total: 303 } },
  { key: "fake", koko: false, deivid: false, row: { ...base, order_ref: `TEST-KOKO-F${stamp}`, items: [watch], subtotal: 189, total: 194, excluded_from_stock: true } },
];

async function main() {
  const ins = await sb.from("orders").insert(cases.map((c) => c.row)).select("id, order_ref");
  if (ins.error) throw new Error(`insert: ${ins.error.message}`);
  try {
    // 1. no address set: warning only, nothing breaks
    delete process.env.KOKO_NOTIFY_EMAIL;
    const none = await notifyKoko(cases[0].row.order_ref);
    ok("KOKO_NOTIFY_EMAIL missing -> no-address, no throw", none === "no-address", none);

    // 2. the real path (env), to the test address
    process.env.KOKO_NOTIFY_EMAIL = to;
    for (const c of cases) {
      const k = await notifyKoko(c.row.order_ref);
      ok(`${c.key}: Коко ${c.koko ? "gets it" : "gets nothing"}`, c.koko ? k === "sent" : k === "not-his", k);
      // Деивид: the partner notifier, unchanged, with its test-address option (the fake one is women's-jewellery-free: not his anyway)
      const d = await notifyPartnerOnce(c.row.order_ref, { to: [to] });
      ok(`${c.key}: Деивид ${c.deivid ? "gets it" : "gets nothing"}`, c.deivid ? d === "sent" : d === "not-jewellery", d);
    }

    // 3. a paid-card mixed order and an unpaid card attempt
    ok("card unpaid -> not Коко's", !kokoGets({ ...cases[0].row, payment_method: "card", payment_status: "pending" }));
    ok("card paid -> Коко's", kokoGets({ ...cases[0].row, payment_method: "card", payment_status: "paid" }));
    ok("gift-only non-jewellery line does not make it his", !kokoGets({ ...cases[1].row, items: [jewel, gift] }));

    // 4. no money figures besides the amount to collect
    const v = partnerView(cases[2].row);
    const html = buildKokoEmail(v);
    ok("subject", kokoSubject(v) === `Нова поръчка ${cases[2].row.order_ref} – Yachting Black (+1)`, kokoSubject(v));
    ok("no turnover / profit / ROAS words", !/оборот|печалба|ROAS|статист/i.test(html));
    ok("button to his panel", html.includes(`/lr-panel-v8m3q/za-prashtane#parcel-${cases[2].row.order_ref}`));
    if (outDir) {
      for (const c of [cases[0], cases[2]]) writeFileSync(`${outDir}/koko-${c.key}.html`, buildKokoEmail(partnerView(c.row)));
      writeFileSync(`${outDir}/koko-card.html`, buildKokoEmail(partnerView({ ...cases[2].row, payment_method: "card", payment_status: "paid" })));
    }
  } finally {
    const del = await sb.from("orders").delete().like("order_ref", `TEST-KOKO-%${stamp}`).select("order_ref");
    ok("test orders deleted", (del.data?.length ?? 0) === cases.length, del.error?.message ?? String(del.data?.length));
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
