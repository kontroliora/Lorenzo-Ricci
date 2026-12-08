import { NextResponse, type NextRequest } from "next/server";
import { AUTO_CONFIRM_ON } from "@/lib/auto-confirm-rules";
import { supabaseAdmin } from "../supabase-admin";
import { COLLECTION_PIECES } from "../new-collection";
import { NEW_COLLECTION_PRODUCTS } from "../new-collection-products";
import { applyOverride, getPriceOverrides } from "../price-overrides";
import type { PartnerHistoryRow } from "./orders";
import { getRiskMap } from "../customer-risk";
import { riskLevel, internalReason, externalReason, externalVerdict } from "../customer-risk-shared";
import { PARTNER_COOKIE, partnerFromCookie, type Partner } from "./access";
import { pickupInfoOf } from "./pickup";
import { econtPickupFacts } from "../pickup-facts";
import { mixedInfo, type MixedParcel } from "../mixed-view";
import { hasCardMoney } from "../payments";
import {
  PARTNER_FILTERS, PARTNER_ORDER_COLUMNS, PARTNER_SINCE, REAL_STATUS_LABEL, matchesFilter, money, partnerDuplicates, partnerView, partnerVisible, pieceInfo,
  type PartnerFilter, type PartnerOrderView,
} from "./orders";

// Server side of /partner (service role, AFTER the partner checks). Every route of /api/partner calls requirePartner() first.

export const forbidden = () => NextResponse.json({ error: "Forbidden" }, { status: 403 });
export const noStore = { "Cache-Control": "no-store, private" };

/** The enabled partner of this request, or a 403 response (no / bad / expired / revoked cookie, or disabled). */
export async function requirePartner(req: NextRequest): Promise<Partner | NextResponse> {
  const p = await partnerFromCookie(req.cookies.get(PARTNER_COOKIE)?.value);
  return p ?? forbidden();
}

type Row = Record<string, unknown>;

/** One order he may see (by reference), with his state; null when it is not his (not jewellery, unpaid card, unknown). */
export async function partnerOrderRow(ref: string): Promise<Row | null> {
  const { data, error } = await supabaseAdmin().from("orders").select(PARTNER_ORDER_COLUMNS).eq("order_ref", ref).maybeSingle();
  if (error) throw new Error(error.message);
  return data && partnerVisible(data as Row) ? (data as Row) : null;
}

export async function listPartnerOrders(filter: PartnerFilter): Promise<{ orders: PartnerOrderView[]; counts: Record<PartnerFilter, number> }> {
  const sb = supabaseAdmin();
  const rows: Row[] = [];
  for (let from = 0; from < 5000; from += 1000) {
    // id + email + excluded_from_stock are read ONLY to find repeat orders (partnerDuplicates); partnerView never copies them
    const { data, error } = await sb.from("orders").select(`${PARTNER_ORDER_COLUMNS}, id, email, excluded_from_stock`)
      .gte("created_at", PARTNER_SINCE).order("created_at", { ascending: false }).range(from, from + 999);
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as Row[]));
    if (!data || data.length < 1000) break;
  }
  // orders the owner marked "не е дубликат" (column from supabase/orders_duplicates.sql: a missing column just means none)
  try {
    const dis = await sb.from("orders").select("order_ref").not("duplicate_dismissed_at", "is", null).gte("created_at", PARTNER_SINCE);
    if (!dis.error) { const ds = new Set((dis.data ?? []).map((d) => String((d as Row).order_ref))); for (const r of rows) if (ds.has(String(r.order_ref))) r.duplicate_dismissed_at = "x"; }
  } catch { /* optional */ }
  const dups = partnerDuplicates(rows);
  const mine = rows.filter(partnerVisible);
  const refs = mine.map((r) => String(r.order_ref));
  const states = new Map<string, Row>();
  for (let i = 0; i < refs.length; i += 200) {
    const { data, error } = await sb.from("partner_order_state").select("order_ref, status, note, updated_at").in("order_ref", refs.slice(i, i + 200));
    if (error) throw new Error(error.message);
    for (const s of (data ?? []) as Row[]) states.set(String(s.order_ref), s);
  }
  // HIS parcel's waybill (order_shipments, 01.12.2026): a mixed order's order-level number may be Коко's parcel. No parcel rows
  // (table not there yet / old order) = the order's own number, as before.
  const hisAwb = new Map<number, string | null>();
  const hisCancelled = new Set<number>();   // his parcel alone was cancelled (a mixed order whose other part still goes): the card says so
  const parcelsOf = new Map<number, (MixedParcel & { order_id: number; goods_amount: number; mixed: boolean })[]>();
  const ids = mine.map((r) => Number(r.id)).filter((n) => Number.isFinite(n));
  if (ids.length) {
    const ps = await sb.from("order_shipments").select("order_id, ship_group, tracking_number, status, items, mixed, goods_amount, cod_amount, shipping_amount, econt_label_status, econt_shipment_number").in("order_id", ids);
    if (!ps.error) for (const p of (ps.data ?? []) as { order_id: number; ship_group: "partner" | "fulfillment"; tracking_number: string | null; status: string; items: MixedParcel["items"]; mixed: boolean; goods_amount: number; cod_amount: number; shipping_amount: number }[]) {
      const n = { ...p, items: Array.isArray(p.items) ? p.items : [], goods_amount: Number(p.goods_amount) || 0, cod_amount: Number(p.cod_amount) || 0, shipping_amount: Number(p.shipping_amount) || 0 };
      parcelsOf.set(p.order_id, [...(parcelsOf.get(p.order_id) ?? []), n]);
      if (p.ship_group === "partner") { hisAwb.set(p.order_id, p.status === "shipped" ? p.tracking_number : null); if (p.status === "cancelled") hisCancelled.add(p.order_id); }
      else if (!hisAwb.has(p.order_id)) hisAwb.set(p.order_id, null);
    }
  }
  const awbFor = (r: Row): string | null => (hisAwb.has(Number(r.id)) ? hisAwb.get(Number(r.id)) ?? null : r.status === "shipped" && r.tracking_number ? String(r.tracking_number) : null);
  const facts = await econtPickupFacts(mine.map(awbFor).filter((a): a is string => !!a));
  const all = mine.map((r) => {
    const v = partnerView(r, states.get(String(r.order_ref)) as never, dups.get(String(r.order_ref)));
    if (hisCancelled.has(Number(r.id))) v.real = { key: "cancelled", label: REAL_STATUS_LABEL.cancelled };
    // a MIXED order (owner, 02.12.2026): the orange "СМЕСЕНА · 2 пратки" block, and his parcel's money as the parcel row has it now
    // (the delivery fee sits on the parcel whose delivery the customer pays: the more expensive one, lib/shipment-split.ts)
    const rows = parcelsOf.get(Number(r.id)) ?? [];
    const card = hasCardMoney(r as never);
    const m = rows.length > 1 ? mixedInfo(rows, "partner", { card, fee: Math.min(Number(r.total) || 0, Number(r.shipping_cost) || 0) }) : null;
    if (m) {
      v.mixedInfo = { badge: m.badge, lines: m.lines };
      const his = rows.find((x) => x.ship_group === "partner");
      if (his && v.market === "bg") {
        v.shipping = his.shipping_amount;
        v.total = Math.round((his.goods_amount + his.shipping_amount) * 100) / 100;
        if (!card) v.payment = { kind: "cod", label: `НАЛОЖЕН ПЛАТЕЖ — ${money(his.cod_amount, "bg")}`, collect: his.cod_amount };
      }
    }
    const awb = awbFor(r);
    if (awb) v.pickup = pickupInfoOf(facts.get(awbOf(awb)));
    return v;
  });
  await attachHistory(sb, mine, all);
  // НЕКОРЕКТЕН / ВНИМАНИЕ badge (owner 27.11.2026): the level and the short reason only - no links to other orders, no notes.
  try {
    const risk = await getRiskMap(sb, mine.map((r) => String(r.phone ?? "")));
    mine.forEach((r, i) => {
      const k = risk[String(r.phone ?? "").trim()];
      const level = riskLevel(k);
      if (k && level) all[i].risk = { level, reason: [internalReason(k), externalReason(k), k.manual?.flagged ? "маркиран от магазина" : ""].filter(Boolean).join(" · ") };
      const v = externalVerdict(k);
      if (v) all[i].nekorekten = v.n;   // green "чист" (0) / red "N сигнала" pill (owner 07.12.2026)
    });
  } catch (e) { console.error("[partner] risk unavailable:", e instanceof Error ? e.message : e); }
  // Авто-потвърждение (owner 07.12.2026): an order waiting for it is not his to call - not under "Нови" (still under "Всички").
  try {
    // only while the automatic confirmation is ON (owner 07.12.2026 evening: OFF - every order is his to call)
    const w = AUTO_CONFIRM_ON
      ? await sb.from("orders").select("order_ref").eq("status", "new").eq("auto_confirm_state", "pending").in("order_ref", all.map((o) => o.ref))
      : { data: [], error: null };
    if (!w.error) { const set = new Set((w.data ?? []).map((r: { order_ref: string }) => r.order_ref)); for (const o of all) if (set.has(o.ref)) o.autoWait = true; }
  } catch { /* the columns are not there yet: nothing waits */ }
  const fits = (o: PartnerOrderView, f: PartnerFilter) => !(f === "new" && o.autoWait) && matchesFilter(o.real.key, f, o.pickup);
  const counts = Object.fromEntries(PARTNER_FILTERS.map((f) => [f, all.filter((o) => fits(o, f)).length])) as Record<PartnerFilter, number>;
  return { orders: all.filter((o) => fits(o, filter)), counts };
}

const awbOf = (t: unknown) => String(t ?? "").replace(/\s+/g, "");

export type PartnerPiece = { slug: string; model: string; color: string; stone: string; sku: string; image: string; price: number; stock: number | null; onSale: boolean };

/** The read-only "Бижута" list: every women's piece with photo, price (incl. a price override) and current stock. */
export async function partnerPieces(): Promise<PartnerPiece[]> {
  const [overrides, inv] = await Promise.all([
    getPriceOverrides().catch(() => new Map()),
    supabaseAdmin().from("wallet_inventory").select("slug, stock").in("slug", COLLECTION_PIECES.map((p) => p.slug)),
  ]);
  const stock = new Map(((inv.data ?? []) as { slug: string; stock: number }[]).map((r) => [r.slug, r.stock]));
  return COLLECTION_PIECES.map((p) => {
    const base = NEW_COLLECTION_PRODUCTS.find((x) => x.slug === p.slug)!;
    const product = applyOverride(base, overrides);
    const info = pieceInfo(p.slug)!;
    return {
      slug: p.slug, model: info.model, color: info.color, stone: info.stone, sku: info.sku,
      image: product.images?.[0]?.src ?? product.coverImage?.src ?? "/logo.webp",
      price: product.price, stock: stock.has(p.slug) ? Number(stock.get(p.slug)) : null, onSale: !product.hidden,
    };
  });
}

// ── History on his orders (owner, 27.11.2026) ───────────────────────────────
// The shop's history rows (order_status_log: status, calls, label) + his own marks (partner_status_log), only for the orders he may
// see (`mine` is already cut by partnerVisible). The text of an internal comment, fake-marks and print rows are not copied.
const HIDDEN_FOR_PARTNER = new Set(["маркиране", "печат", "върната стока", "некоректен", "nekorekten"]);   // he sees the НЕКОРЕКТЕН badge, not our notes
async function attachHistory(sb: ReturnType<typeof supabaseAdmin>, mine: Row[], views: PartnerOrderView[]): Promise<void> {
  try {
    const { whoName, actionText, PARTNER_NAME, collapseEmailConfirm, isEmailConfirm } = await import("../admin-names");
    const byRef = new Map(views.map((v) => [v.ref, v]));
    const refById = new Map(mine.map((r) => [Number((r as { id?: number }).id), String(r.order_ref)]));
    const ids = [...refById.keys()].filter((n) => Number.isFinite(n));
    const push = (ref: string, row: PartnerHistoryRow) => { const v = byRef.get(ref); if (v) (v.history ??= []).push(row); };
    for (let i = 0; i < ids.length; i += 300) {
      // 08.12.2026: at most 1000 rows a request - read page by page, or the newest history rows are lost
      const data: unknown[] = [];
      for (let from = 0; ; from += 1000) {
        const { data: page } = await sb.from("order_status_log").select("order_id, old_status, new_status, changed_by_email, changed_at")
          .in("order_id", ids.slice(i, i + 300)).order("changed_at").order("order_id").order("change_number").range(from, from + 999);
        data.push(...(page ?? []));
        if ((page ?? []).length < 1000) break;
      }
      for (const r of collapseEmailConfirm((data ?? []) as { order_id: number; old_status: string | null; new_status: string | null; changed_by_email: string | null; changed_at: string }[])) {
        if (HIDDEN_FOR_PARTNER.has(r.old_status ?? "")) continue;
        // Коко's parcel of a mixed order is not his: its label / status rows (and the hand-over rows naming it) stay out
        if (/пратка Коко/.test(`${r.old_status ?? ""} ${r.new_status ?? ""}`)) continue;
        const text = r.old_status === "коментар" ? "Коментар" : actionText(r);
        push(refById.get(r.order_id) ?? "", { text, who: isEmailConfirm(r) ? "" : whoName(r.changed_by_email), at: r.changed_at });
      }
    }
    const refs = [...byRef.keys()];
    const WORD: Record<string, string> = { new: "без отметка", called: "Обадено", confirmed: "Потвърдена (партньор)", cancelled: "Отказана (партньор)", no_answer: "Не вдига (партньор)" };
    for (let i = 0; i < refs.length; i += 300) {
      const { data } = await sb.from("partner_status_log").select("order_ref, old_status, new_status, changed_at").in("order_ref", refs.slice(i, i + 300));
      for (const r of (data ?? []) as { order_ref: string; old_status: string | null; new_status: string | null; changed_at: string }[]) {
        push(r.order_ref, { text: r.new_status !== r.old_status ? WORD[r.new_status ?? ""] ?? String(r.new_status) : "Бележка", who: PARTNER_NAME, at: r.changed_at });
      }
    }
    for (const v of views) v.history?.sort((a, b) => a.at.localeCompare(b.at));
  } catch (e) {
    console.error("[partner] history unavailable:", e instanceof Error ? e.message : e);   // the list still works without it
  }
}
