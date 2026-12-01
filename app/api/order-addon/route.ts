import { NextRequest, NextResponse, after } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { getProductBySlug } from "@/lib/products";
import { getPriceOverrides, applyOverride } from "@/lib/price-overrides";
import { NEW_COLLECTION_SLUGS, pieceLive } from "@/lib/new-collection";
import { verifyAddonToken } from "@/lib/addon-token";
import { POST_PURCHASE_ENABLED, POST_PURCHASE_DISCOUNT, addonBlockReason, addonEventId, addonPrice, type AddonOrderState } from "@/lib/post-purchase";
import { hasCardMoney } from "@/lib/payments";
import { sendAdminEmail, sendCapiPurchase } from "@/lib/order-notify";
import { restockLines } from "@/lib/payment-orders";
import type { CapiContext } from "@/lib/meta-capi";

// POST /api/order-addon {ref, token, slug} - the thank-you screen's "Добави към поръчката си" (lib/post-purchase.ts).
// Adds ONE women's collection piece at the post-purchase price as a new line of the SAME cash-on-delivery order: items, subtotal and
// total (= the cash-on-delivery amount) grow by its price; delivery, gifts and the other lines are not touched.
//
// Order of the steps, so a failure never leaves half an addition:
//   1. token (this browser placed the order) -> order still "new", cash on delivery, no Econt waybill / tracking number;
//   2. the audit row in order_addons (its UNIQUE (order_id, seq) also stops a double tap from adding twice);
//   3. the stock unit (reserve_wallet_stock);
//   4. the order, updated ONLY if it is still new, unlabelled and at the total read in step 1 (the team confirming it at the same
//      moment wins: nothing is added, the unit and the audit row are given back);
//   5. order_status_log line; after the answer: Meta Purchase for the added amount (event id "<ref>-addon-<n>") + team e-mail.

const MAX_ADDONS = 3;
const round2 = (n: number) => Math.round(n * 100) / 100;
const fail = (status: number, code: string, error: string) => NextResponse.json({ ok: false, code, error }, { status });

type OrderRow = AddonOrderState & {
  id: number; order_ref: string; name: string | null; phone: string | null; email: string | null; city: string | null;
  post_code: string | null; items: unknown; subtotal: number | null; total: number | null; payment_status?: string | null;
  stripe_payment_intent?: string | null;
};

const BASE = "id, order_ref, name, phone, email, city, post_code, items, subtotal, total, status, call_state, tracking_number, ship_country, excluded_from_stock";
const SELECTS = [
  `${BASE}, payment_method, payment_status, stripe_payment_intent, econt_shipment_number, econt_label_status`,
  `${BASE}, payment_method, payment_status, stripe_payment_intent`,
  BASE,
];

async function readOrder(ref: string): Promise<OrderRow | null> {
  const sb = supabaseAdmin();
  for (const cols of SELECTS) {
    const q = await sb.from("orders").select(cols).eq("order_ref", ref).limit(1);
    if (q.error) continue; // a column not migrated yet: the next, shorter list
    return ((q.data ?? [])[0] as unknown as OrderRow) ?? null;
  }
  return null;
}

export async function POST(req: NextRequest) {
  if (!POST_PURCHASE_ENABLED) return fail(404, "off", "Офертата не е активна.");
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return fail(400, "bad_request", "Невалидна заявка."); }

  const claim = verifyAddonToken(body.token);
  if (!claim.ok) return fail(403, claim.reason, claim.reason === "expired" ? "Времето за добавяне към тази поръчка изтече." : "Невалидна заявка.");
  const ref = claim.orderRef;
  if (typeof body.ref === "string" && body.ref !== ref) return fail(403, "invalid", "Невалидна заявка.");

  const slug = typeof body.slug === "string" ? body.slug : "";
  const raw = slug && NEW_COLLECTION_SLUGS.has(slug) ? getProductBySlug(slug) : undefined;
  if (!raw || !raw.inStock || !pieceLive(slug)) return fail(400, "bad_item", "Този продукт не е наличен.");
  const product = applyOverride(raw, await getPriceOverrides());
  const unit = addonPrice(product.price);

  const order = await readOrder(ref);
  if (!order) return fail(404, "no_order", "Поръчката не е намерена.");
  if (hasCardMoney(order)) return fail(409, "card", "Добавянето е налично само за поръчки с наложен платеж.");
  const blocked = addonBlockReason(order);
  if (blocked) return fail(409, "locked", blocked);

  const sb = supabaseAdmin();
  const oldTotal = round2(Number(order.total) || 0);
  const oldSubtotal = round2(Number(order.subtotal) || 0);
  const newTotal = round2(oldTotal + unit);

  // 2. Audit row first (fails closed while supabase/order_addons.sql has not run).
  const prev = await sb.from("order_addons").select("seq").eq("order_id", order.id).order("seq", { ascending: false }).limit(1);
  if (prev.error) { console.error("[order-addon] order_addons read failed:", prev.error.message); return fail(503, "unavailable", "Не успяхме да добавим продукта. Моля, опитайте отново."); }
  const seq = (Number((prev.data ?? [])[0]?.seq) || 0) + 1;
  if (seq > MAX_ADDONS) return fail(409, "limit", "Към тази поръчка вече са добавени няколко продукта.");
  const eventId = addonEventId(ref, seq);
  const ins = await sb.from("order_addons").insert({
    order_id: order.id, order_ref: ref, seq, slug, name: product.name, list_price: product.price, unit_price: unit,
    discount_pct: Math.round(POST_PURCHASE_DISCOUNT * 10000) / 100, old_total: oldTotal, new_total: newTotal, event_id: eventId,
    ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null, user_agent: req.headers.get("user-agent")?.slice(0, 400) ?? null,
  }).select("id").single();
  if (ins.error || !ins.data) {
    if (/duplicate key|23505/i.test(ins.error?.message ?? "")) return fail(409, "busy", "Продуктът току-що беше добавен. Моля, изчакайте секунда.");
    console.error("[order-addon] audit insert failed:", ins.error?.message);
    return fail(503, "unavailable", "Не успяхме да добавим продукта. Моля, опитайте отново.");
  }
  const auditId = (ins.data as { id: number }).id;
  const undoAudit = () => sb.from("order_addons").delete().eq("id", auditId).then(() => undefined, () => undefined);

  // 3. The stock unit.
  const res = await sb.rpc("reserve_wallet_stock", { p_items: [{ slug, qty: 1 }] });
  if (res.error || (res.data && (res.data as { ok?: boolean }).ok === false)) {
    await undoAudit();
    return fail(409, "sold_out", `${product.name} току-що се изчерпа.`);
  }

  // 4. The order - only if nothing changed since step 1.
  const line = {
    name: product.name, sku: product.sku, slug, price: unit, currency: product.currency, quantity: 1, qty: 1,
    addon: true, listPrice: product.price,   // "добавено след поръчката" at -discount: the panel and the e-mails read price
  };
  const items = [...(Array.isArray(order.items) ? order.items : []), line];
  let upd = sb.from("orders")
    .update({ items, subtotal: round2(oldSubtotal + unit), total: newTotal })
    .eq("id", order.id).eq("status", "new").eq("total", oldTotal).is("tracking_number", null);
  if (order.econt_label_status !== undefined) upd = upd.not("econt_label_status", "in", "(pending,created)");
  const done = await upd.select("id");
  if (done.error || !done.data?.length) {
    await restockLines(sb, [{ slug, quantity: 1 }], "добавяне след поръчка").catch((e) => console.error("[order-addon] restock failed:", e));
    await undoAudit();
    const now = await readOrder(ref);
    const why = now ? addonBlockReason(now) : null;
    return fail(409, why ? "locked" : "changed", why ?? "Поръчката току-що беше променена. Моля, опитайте отново.");
  }

  // 5. History line (best effort) + Meta + the team.
  await sb.from("order_status_log").insert({
    order_id: order.id, old_status: "добавен продукт",
    new_status: `${product.name} · €${unit.toFixed(2)} (−${Math.round(POST_PURCHASE_DISCOUNT * 100)}%) · наложен платеж €${oldTotal.toFixed(2)} → €${newTotal.toFixed(2)}`,
    changed_by: null, changed_by_email: "клиент (след поръчката)",
  }).then(({ error }) => { if (error) console.error("[order-addon] status log failed:", error.message); });

  const ctx: CapiContext = {
    ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? req.headers.get("x-real-ip") ?? undefined,
    userAgent: req.headers.get("user-agent") ?? undefined,
    fbc: req.cookies.get("_fbc")?.value ?? undefined,
    fbp: req.cookies.get("_fbp")?.value ?? undefined,
    externalId: req.cookies.get("lr_xid")?.value ?? undefined,
    sourceUrl: req.headers.get("referer") ?? undefined,
  };
  const capiOrder = { customer: { name: order.name, email: order.email, phone: order.phone, city: order.city, postCode: order.post_code }, items: [{ sku: product.sku, quantity: 1 }] };
  after(() => Promise.allSettled([
    sendCapiPurchase(capiOrder, ref, unit, ctx, { eventId }),
    sendAdminEmail(
      `➕ Добавен продукт към ${ref}`,
      `<p>Клиентът добави към поръчка <b>${ref}</b> от страницата „Благодарим“:</p>` +
      `<p><b>${product.name}</b> - €${unit.toFixed(2)} (вместо €${product.price.toFixed(2)}, −${Math.round(POST_PURCHASE_DISCOUNT * 100)}%)</p>` +
      `<p>Наложен платеж: €${oldTotal.toFixed(2)} → <b>€${newTotal.toFixed(2)}</b></p>`,
    ),
  ]).then((r) => r.forEach((x) => { if (x.status === "rejected") console.error("[order-addon] notification failed:", x.reason); })));

  return NextResponse.json({ ok: true, eventId, value: unit, sku: product.sku, name: product.name, total: newTotal });
}
