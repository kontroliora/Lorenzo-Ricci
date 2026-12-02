// "СМЕСЕНА · 2 пратки" (owner, 02.12.2026): what the order card, the parcel in „За изпълнение“ and Деивид's panel show for a MIXED
// order, the same words everywhere. Pure (panels, partner panel, tests).
//
//   СМЕСЕНА · 2 пратки                                       (big orange label)
//   Ти пращаш: Колие Lumen Gold · НП €104.00 · доставка за наша сметка
//   Другата пратка: Часовник Yachting праща Коко от Княжево · за изпращане
//
// Who pays the delivery comes from the parcels (lib/shipment-split.ts customerPaysDelivery: the parcel that carries the order's fee);
// until either parcel has a label it is only the starting guess, and the text says it is decided with Econt's price.

import { MIXED_BADGE, customerPaysDelivery, type ShipGroupKey } from "./shipment-split";

export type MixedParcel = {
  ship_group: ShipGroupKey;
  status: string;
  items: { name?: unknown; slug?: unknown; quantity?: unknown; qty?: unknown; gift?: unknown }[];
  cod_amount: number;
  shipping_amount: number;
  econt_label_status?: string | null;
  econt_shipment_number?: string | null;
  tracking_number?: string | null;
  handed_over_at?: string | null;
};
export type MixedSide = { who: string; office: string; products: string; cod: number; delivery: "client" | "ours" | "undecided"; status: string };
export type MixedInfo = { badge: string; mine: MixedSide | null; other: MixedSide | null; parts: MixedSide[]; lines: string[] };

const WHO: Record<ShipGroupKey, string> = { fulfillment: "Коко", partner: "Деивид" };
const OFFICE: Record<ShipGroupKey, string> = { fulfillment: "Княжево", partner: "Ракитово" };
const STATUS: Record<string, string> = {
  pending: "за изпращане", shipped: "изпратена", delivered: "доставена", cancelled: "отказана",
  returning: "връща се", returned: "върната", restocked: "върната",
};
const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

const productsOf = (p: MixedParcel) =>
  (p.items ?? []).map((l) => {
    const q = Math.max(1, Number(l.quantity ?? l.qty ?? 1) || 1);
    const n = String(l.name ?? l.slug ?? "продукт").replace(/^ПОДАРЪК:\s*/, "");
    return `${l.gift ? "подарък: " : ""}${q > 1 ? `${n} × ${q}` : n}`;
  }).join(", ") || "—";

/** The decision is made (the label step priced both parcels) once either parcel has a label, an error from that step, or has left. */
const decided = (ps: MixedParcel[]) => ps.some((p) => p.status !== "pending" || !!p.tracking_number || !!p.econt_shipment_number || ["created", "error", "pending"].includes(String(p.econt_label_status ?? "none")));

/**
 * The mixed block of an order, or null when it has one parcel. viewer: the group of the person looking (Коко = "fulfillment",
 * Деивид = "partner"): "Ти пращаш" + "Другата пратка"; null (the owner): one line per parcel.
 * card: paid by card (both parcels collect 0; we pay both deliveries). fee: the order's delivery fee (shipping_cost).
 */
export function mixedInfo(parcels: MixedParcel[], viewer: ShipGroupKey | null, opts: { card: boolean; fee: number }): MixedInfo | null {
  const live = parcels.filter((p) => p.status !== "cancelled");
  const all = parcels.length >= 2 ? parcels : null;
  if (!all || new Set(all.map((p) => p.ship_group)).size < 2) return null;
  const sure = decided(live);
  const side = (p: MixedParcel): MixedSide => ({
    who: WHO[p.ship_group], office: OFFICE[p.ship_group], products: productsOf(p),
    cod: opts.card ? 0 : r2(Math.max(0, p.cod_amount - p.shipping_amount)),
    // a €0 fee (free-shipping orders before 01.12) leaves no mark on the parcels: decided only on the label
    delivery: opts.card ? "ours" : opts.fee <= 0 ? "undecided" : customerPaysDelivery({ mixed: true, shipping_amount: p.shipping_amount }) ? "client" : "ours",
    status: STATUS[p.status] ?? p.status,
  });
  const parts = (["fulfillment", "partner"] as ShipGroupKey[]).map((g) => all.find((p) => p.ship_group === g)!).map(side);
  const deliveryText = (s: MixedSide) =>
    s.delivery === "client" ? `доставка за клиента${sure || opts.card ? "" : " (засега: решава се по цената на Еконт при товарителницата)"}`
      : s.delivery === "ours" ? `доставка за наша сметка${sure || opts.card ? "" : " (засега: решава се по цената на Еконт при товарителницата)"}`
        : "доставка: по-скъпата пратка е за клиента (решава се при товарителницата)";
  const money = (s: MixedSide) => (opts.card ? "платено с карта" : `НП €${s.cod.toFixed(2)}`);
  const mineIdx = viewer ? parts.findIndex((s) => s.who === WHO[viewer]) : -1;
  const mine = mineIdx >= 0 ? parts[mineIdx] : null;
  const other = mineIdx >= 0 ? parts[1 - mineIdx] : null;
  const lines = mine && other
    ? [
      `Ти пращаш: ${mine.products} · ${money(mine)} · ${deliveryText(mine)}`,
      `Другата пратка: ${other.products} праща ${other.who} от ${other.office} · ${other.status}`,
    ]
    : parts.map((s) => `${s.who} от ${s.office}: ${s.products} · ${money(s)} · ${deliveryText(s)} · ${s.status}`);
  return { badge: MIXED_BADGE, mine, other, parts, lines };
}
