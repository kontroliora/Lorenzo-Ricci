import { NextResponse } from "next/server";
import { kv } from "@vercel/kv";
import { getAdminSession } from "@/lib/supabase/admin-db";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { analyzeShipment, getRawStatuses, getShipmentStatusesRaw } from "@/lib/econt";
import { pickupInfoOf, type PickupFacts } from "@/lib/partner/pickup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// TEMPORARY (owner, 02.12.2026): one-off READ-ONLY audit of "Непотърсени (в офиса)". Asks Econt FRESH (no 1-hour cache) for every
// shipped parcel of the last 30 days, refreshes the cache with the answer, and returns each parcel with its facts + the last Econt
// events, so the list can be split into waiting / going back / unclear. Owner only. Changes no order. Remove after the audit.
type Ev = { destinationType?: string; officeName?: string; time?: number; destinationDetails?: string };

export async function GET(req: Request) {
  const me = await getAdminSession();
  if (me?.role !== "owner") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  // ?awb=a,b: Econt's raw answer for those numbers (to see why a number comes back without a status)
  const ask = new URL(req.url).searchParams.get("awb");
  if (ask) {
    const list = ask.split(",").map((a) => a.replace(/\D/g, "")).filter(Boolean).slice(0, 20);
    try { return NextResponse.json({ raw: await getShipmentStatusesRaw(list) }, { headers: { "Cache-Control": "no-store" } }); }
    catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 }); }
  }
  const sb = supabaseAdmin();
  const now = Date.now();
  const since = new Date(now - 30 * 86_400_000).toISOString();
  const { data: orders, error } = await sb.from("orders").select("id, order_ref, name, phone, status, tracking_number, total, payment_method, payment_status, is_international, created_at")
    .gte("created_at", since).limit(2000);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const ids = (orders ?? []).map((o) => o.id);
  const { data: parcels } = await sb.from("order_shipments").select("order_id, ship_group, status, tracking_number, cod_amount").in("order_id", ids);
  const byOrder = new Map<number, { ship_group: string; status: string; tracking_number: string | null; cod_amount: number }[]>();
  for (const p of parcels ?? []) byOrder.set(p.order_id, [...(byOrder.get(p.order_id) ?? []), p as never]);
  const cands: { ref: string; name: string; phone: string; group: string; awb: string; cod: number }[] = [];
  for (const o of orders ?? []) {
    if (o.is_international) continue;
    const ps = byOrder.get(o.id);
    const cod = o.payment_method === "card" ? 0 : Number(o.total) || 0;
    const list = ps?.length
      ? ps.filter((p) => p.status === "shipped" && p.tracking_number).map((p) => ({ group: p.ship_group, awb: String(p.tracking_number), cod: Number(p.cod_amount) || 0 }))
      : o.status === "shipped" && o.tracking_number ? [{ group: "fulfillment", awb: String(o.tracking_number), cod }] : [];
    for (const p of list) cands.push({ ref: String(o.order_ref), name: String(o.name ?? ""), phone: String(o.phone ?? ""), ...p, awb: p.awb.replace(/\s+/g, "") });
  }
  const awbs = [...new Set(cands.map((c) => c.awb))];
  const cached = awbs.length ? await kv.mget<(PickupFacts | null)[]>(...awbs.map((a) => `partner-pickup:${a}`)) : [];
  const cachedOf = new Map(awbs.map((a, i) => [a, cached[i] ?? null]));
  const raw = new Map<string, unknown>();
  for (let i = 0; i < awbs.length; i += 50) for (const [k, v] of await getRawStatuses(awbs.slice(i, i + 50))) raw.set(k, v);
  const rows = [];
  for (const c of cands) {
    const r = raw.get(c.awb) as Record<string, unknown> | undefined;
    const wasListed = !!pickupInfoOf(cachedOf.get(c.awb) ?? null, now);
    if (!r) { if (wasListed) rows.push({ ...c, wasListed, fresh: null }); continue; }
    const a = analyzeShipment(r);
    const f: PickupFacts = { delivered: a.delivered, returning: a.returning, atFinalOffice: a.atFinalOffice, arrivedAtFinalOfficeMs: a.arrivedAtFinalOfficeMs, officeName: a.officeName };
    await kv.set(`partner-pickup:${c.awb}`, f, { ex: 3600 });
    const info = pickupInfoOf(f, now);
    if (!wasListed && !info) continue;
    const ev = (Array.isArray(r.trackingEvents) ? r.trackingEvents : []) as Ev[];
    rows.push({
      ...c, wasListed, nowListed: !!info, info, facts: f,
      short: r.shortDeliveryStatus ?? null, storageOffice: r.storageOfficeName ?? null, expectedDeliveryDate: r.expectedDeliveryDate ?? null,
      deliveryTime: r.deliveryTime ?? null, returnShipment: r.returnShipmentNumber ?? null,
      keys: Object.keys(r).filter((k) => /return|storage|expire|deadline|keep|until|status/i.test(k)).map((k) => `${k}=${JSON.stringify(r[k]).slice(0, 60)}`),
      last: ev.slice(-4).map((e) => `${e.destinationType}@${e.officeName ?? ""}@${e.time ? new Date(e.time).toISOString().slice(0, 16) : ""}${e.destinationDetails ? `(${String(e.destinationDetails).slice(0, 40)})` : ""}`),
    });
  }
  return NextResponse.json({ checkedAt: new Date(now).toISOString(), parcels: cands.length, rows }, { headers: { "Cache-Control": "no-store" } });
}
