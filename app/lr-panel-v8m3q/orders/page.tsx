import { AdminNav } from "@/components/admin/AdminNav";
import { logout } from "../actions";
import { getOrders, getCustomerHistories, getStatusLog } from "@/lib/orders";
import { getAbandonedCarts } from "@/lib/abandoned-carts-server";
import type { AbandonedCart } from "@/lib/abandoned-carts";
import { modeOfKey } from "@/lib/stripe-mode";
import { getStuckSummary } from "@/lib/checkout-events-server";
import type { StuckSummary } from "@/lib/checkout-events";
import { OrdersBoard } from "./OrdersBoard";
import { ensureShipmentsMany, shipmentsEnabled } from "@/lib/shipments";
import { hasCardMoney } from "@/lib/payments";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { reconcileBeforePanel } from "@/lib/stripe-reconcile";
import { getAdminSession } from "@/lib/supabase/admin-db";
import { STAFF_GROUP_LABEL, cartInScope, orderVisible, type StaffGroup } from "@/lib/staff-scope";
import { staffViewOfOrder } from "@/lib/staff-order-view";
import { StaffBell } from "./StaffBell";
import type { ShipBlockData } from "./ShipBlock";
import type { ShipGroup } from "@/lib/ship-today";
import {
  adminShipCancel, adminShipList, adminShipCreate, adminShipSetOffice, adminShipManual, adminShipPrintOne, adminShipMarkPrinted, adminShipOffices, adminShipPrint, adminShipHandOver, adminShipSaveSender,
  adminCallCarts, adminCallCart,
} from "../za-prashtane/actions";
import { parcelGroupOf } from "@/lib/staff-scope";
import { orderGroups } from "@/lib/shipment-split";
import { econtPickupFacts } from "@/lib/pickup-facts";
import { pickupInfoOf } from "@/lib/partner/pickup";
import { labelMode } from "@/lib/econt-shipping";
import { getRiskMap } from "@/lib/customer-risk";
import { nekorektenConfigured, autoConfirmStartIso } from "@/lib/nekorekten";
import { adminDb } from "@/lib/supabase/admin-db";
import type { CustomerRisk } from "@/lib/customer-risk-shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;   // the server actions of this page (labels: Econt answers 1-2 s each) run under this limit   // risk-actions use undici's ProxyAgent (lib/nekorekten.ts)

// Speed (owner 07.12.2026: "Ускори панела"): the page carried ~80 columns x 1000 orders, most of them null - the column NAMES were
// half of the 6 MB. An empty field (null / "" / [] / {}) is left out before the order goes to the browser: the board only ever reads
// them with ?? / ! / truthiness (checked: no "=== null" on an order field in the board code), so missing = empty there. fbclid is
// only shown as "fbclid ✓" (its first characters on hover). Nothing changes in the database.
function slimOrder<T extends object>(o: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (v === null || v === undefined || v === "") continue;
    if (Array.isArray(v) && v.length === 0) continue;
    if (typeof v === "object" && !Array.isArray(v) && Object.keys(v as object).length === 0) continue;
    out[k] = k === "fbclid" && typeof v === "string" ? v.slice(0, 12) : v;
  }
  return out as T;
}

export default async function OrdersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // Status + filters live in the URL (?status=to_call&pay=card&flags=repeat&m=ro); the board parses them (FiltersButton.tsx).
  const sp = await searchParams;
  const query = Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
  const order = query.order;
  // ?order=LR-XXXX: open the board searching for that order (link of Коко's new-order e-mail, lib/koko/email.ts)
  const initialQuery = typeof order === "string" ? order.trim().slice(0, 40) : "";
  // Was 150 — with >150 orders the oldest (stuck new/confirmed) fell off the
  // panel entirely. Raised so every order shows; paginate properly when it grows.
  // A card payment Stripe has but the board does not (missed webhook) is written first, so nobody ships a paid order as COD.
  const session = await getAdminSession().catch(() => null);
  const role: string = session?.role ?? "employee";
  // Коко works only on "За пращане днес" (owner, 01.12.2026); the middleware already sends him there, this is the second lock.
  // Коко / Деивид (fulfillment, owner 02.12.2026): this same board, cut to HIS group on the server (lib/staff-scope.ts): the list, the
  // counters, the search and ?order= only ever hold his orders; every action re-checks the order (actions.ts fulfillmentBlock).
  const staff: StaffGroup | null = role === "fulfillment" ? session?.shipGroup ?? "koko" : null;
  if ((process.env.STRIPE_SECRET_KEY ?? "").trim()) await reconcileBeforePanel(supabaseAdmin());
  const ordersRaw = await getOrders(1000);
  // the board holds the newest 1000: the search asks the server for anything older (search-actions.ts)
  const loadedSince = ordersRaw.length >= 1000 ? String(ordersRaw[ordersRaw.length - 1].created_at) : null;
  // Коко / Деивид: every order with a parcel of HIS group, mixed included (lib/staff-scope.ts orderVisible); a mixed one is cut to his
  // parcel below, once the parcels are read (lib/staff-order-view.ts).
  const orders = staff ? ordersRaw.filter((o) => orderVisible(staff, o as never)) : ordersRaw;
  const histories = await getCustomerHistories(orders.map((o) => o.phone ?? "").filter(Boolean));
  // Некоректни клиенти: ONE database call for every phone on the page (lib/customer-risk.ts); never takes the page down.
  let risk: Record<string, CustomerRisk> = {};
  try { risk = await getRiskMap(await adminDb(), orders.map((o) => o.phone)); } catch (e) { console.error("[orders] risk unavailable:", e instanceof Error ? e.message : e); }
  if (role === "fulfillment") {
    // Коко: the counts stay (the risk is the customer's), but links only to orders he may open
    const visible = new Set(orders.map((o) => o.id));
    for (const r of Object.values(risk)) r.incidents = r.incidents.filter((i) => visible.has(i.id));
  }
  const log = await getStatusLog(orders.map((o) => o.id), Object.fromEntries(orders.map((o) => [o.id, o.order_ref])));
  // Parcels (order_shipments, 01.12.2026): made on first need (1, or 2 for a mixed order). Before supabase/order_shipments.sql
  // runs the table is missing: the board then works exactly as before (no parcel box).
  try {
    const sb = await adminDb();
    if (await shipmentsEnabled(sb)) {
      const live = orders.filter((o) => !["pending_payment"].includes(String(o.status)));
      const ships = await ensureShipmentsMany(sb, live as never);
      for (const o of orders) {
        const rows = ships.get(o.id);
        if (rows?.length) o.shipments = rows.map((r) => ({
          id: r.id, ship_group: r.ship_group, items: r.items as never, cod_amount: r.cod_amount, shipping_amount: r.shipping_amount, goods_amount: r.goods_amount,
          mixed: r.mixed, status: r.status, return_kind: r.return_kind, tracking_number: r.tracking_number, econt_shipment_number: r.econt_shipment_number,
          econt_label_status: r.econt_label_status, econt_label_error: r.econt_label_error, econt_label_account: r.econt_label_account, paid: hasCardMoney(o),
        }));
      }
    }
  } catch (e) { console.error("[orders] parcels unavailable:", e instanceof Error ? e.message : e); }
  // Mixed order + Коко / Деивид: only HIS parcel's lines and money leave the server (the other man's part is never in the page).
  if (staff) for (let i = 0; i < orders.length; i++) orders[i] = staffViewOfOrder(staff, orders[i]);
  const nowMs = Date.now();
  // "Непотърсени" (owner, 02.12.2026; was in the old /partner panel): shipped parcels waiting at the customer's Econt office since day 3+,
  // so the one who ships it phones the customer to collect it. Коко / Деивид: only HIS parcels. Econt is asked once an hour per parcel.
  try {
    const mine = staff ? parcelGroupOf(staff) : null;
    const recent = nowMs - 30 * 86_400_000;
    const cands: { o: (typeof orders)[number]; group: "partner" | "fulfillment"; awb: string }[] = [];
    for (const o of orders) {
      if (Date.parse(String(o.created_at)) < recent || o.is_international) continue;
      const parcels = o.shipments?.length
        ? o.shipments.filter((p) => p.status === "shipped" && (p.tracking_number || p.econt_shipment_number)).map((p) => ({ group: p.ship_group as "partner" | "fulfillment", awb: String(p.tracking_number || p.econt_shipment_number) }))
        : o.status === "shipped" && o.tracking_number ? [{ group: orderGroups(o as never)[0], awb: String(o.tracking_number) }] : [];
      for (const p of parcels) if (!mine || p.group === mine) cands.push({ o, ...p });
    }
    const facts = await econtPickupFacts(cands.map((c) => c.awb));
    for (const c of cands) {
      const info = pickupInfoOf(facts.get(c.awb.replace(/\s+/g, "")), nowMs);
      if (info) (c.o.pickups ??= []).push({ group: c.group, info });
    }
  } catch (e) { console.error("[orders] pickups unavailable:", e instanceof Error ? e.message : e); }
  // Only the MODE of the site's Stripe key goes to the browser (never the key): the cancel dialog says whether a card order will be refunded.
  const rawKey = (process.env.STRIPE_SECRET_KEY ?? "").trim();
  const stripeKey: "live" | "test" | "none" = !rawKey ? "none" : modeOfKey(rawKey) === "live" ? "live" : "test";
  // "Изоставени колички": a problem reading them must never take the orders page down.
  let carts: AbandonedCart[] = [];
  let stuck: StuckSummary | null = null;
  try { carts = await getAbandonedCarts(nowMs); } catch (e) { console.error("[orders] abandoned carts unavailable:", e instanceof Error ? e.message : e); }
  if (staff) carts = carts.filter((c) => cartInScope(staff, c.items));   // his carts only (Деивид: new-collection carts, as in /partner)
  else { try { stuck = await getStuckSummary(nowMs); } catch { /* the summary is optional */ } }

  // "За изпълнение" = the packing view (was "За пращане днес", owner 02.12.2026) + the call carts at the bottom of "За обаждане".
  // Коко / Деивид: ONE block, his group (the actions read it from the session). Owner / employee: both groups, with a switch.
  const shipGroups: { key: ShipGroup; label: string }[] = staff
    ? [{ key: staff === "womens_jewelry" ? "womens_jewelry" : "main", label: STAFF_GROUP_LABEL[staff] }]
    : [{ key: "main", label: STAFF_GROUP_LABEL.koko }, { key: "womens_jewelry", label: STAFF_GROUP_LABEL.womens_jewelry }];
  const ship: ShipBlockData[] = [];
  for (const g of shipGroups) {
    const asked = staff ? undefined : g.key;   // staff: never chosen by the page, the session decides
    try {
      let cartsOf: Awaited<ReturnType<typeof adminCallCarts>> = [];
      try { cartsOf = await adminCallCarts(asked); } catch (e) { console.error("[orders] call carts unavailable:", e instanceof Error ? e.message : e); }
      ship.push({
        key: g.key as ShipBlockData["key"], label: g.label, initial: await adminShipList(asked), carts: cartsOf,
        api: {
          list: adminShipList.bind(null, asked), create: adminShipCreate.bind(null, asked), setOffice: adminShipSetOffice.bind(null, asked), manual: adminShipManual.bind(null, asked),
          ...(!staff || staff === "womens_jewelry" ? { cancel: adminShipCancel.bind(null, asked) } : {}),
          offices: adminShipOffices, print: adminShipPrint.bind(null, asked), printOne: adminShipPrintOne.bind(null, asked), markPrinted: adminShipMarkPrinted.bind(null, asked), handOver: adminShipHandOver.bind(null, asked), saveSender: adminShipSaveSender.bind(null, asked),
        },
        cartApi: { list: adminCallCarts.bind(null, asked), call: adminCallCart.bind(null, asked) },
      });
    } catch (e) { console.error("[orders] packing view unavailable:", g.key, e instanceof Error ? e.message : e); }
  }

  return (
    <div className="min-h-screen bg-[#0a0e1f] text-white">
      {/* Header */}
      <header className="border-b border-white/8 px-6 py-4">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <div>
            <p className="text-white tracking-widest uppercase" style={{ fontFamily: "Georgia, serif", fontSize: "16px" }}>Lorenzo Ricci</p>
            <p className="font-sans text-[10px] tracking-[0.25em] uppercase text-white/30 mt-0.5">Admin · Поръчки{staff ? ` · ${STAFF_GROUP_LABEL[staff]}` : ""}</p>
          </div>
          <div className="flex items-center gap-4">
          {staff === "womens_jewelry" && <StaffBell />}
          <form action={logout}>
            <button type="submit" className="font-sans text-xs text-white/35 hover:text-white tracking-widest uppercase transition-colors">Изход ↗</button>
          </form>
          </div>
        </div>
      </header>

      {/* Admin navigation */}
      <AdminNav role={role} />

      {/* Summary counters + filterable list */}
      <OrdersBoard orders={orders.map(slimOrder)} histories={histories} log={log} nowMs={nowMs} query={query} carts={carts} stuck={stuck} stripeKey={stripeKey} role={role} staffGroup={staff} ship={ship} labelsMode={labelMode()} risk={risk} extConfigured={nekorektenConfigured()} autoStart={autoConfirmStartIso()} initialQuery={initialQuery} loadedSince={loadedSince} />
    </div>
  );
}
