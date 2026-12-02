import { NextResponse } from "next/server";
import { getAdminSession } from "@/lib/supabase/admin-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// TEMPORARY (owner, 02.12.2026): one-off READ-ONLY pull of every Econt waybill made from our accounts in the last days
// (getMyAWB, sender side) + its current status (getShipmentStatuses), to reconcile waybills made in Econt's own app with the panel.
// Owner only. No database access at all, no Econt create / update / cancel call, no cache write. Remove after the reconciliation.

const BASE = "https://ee.econt.com/services/Shipments/ShipmentService";
const basic = (u: string, p: string) => "Basic " + Buffer.from(`${u}:${p}`).toString("base64");

function accounts(): { name: string; auth: string }[] {
  const out: { name: string; auth: string }[] = [];
  const lrU = (process.env.ECONT_USER ?? "").trim(), lrP = process.env.ECONT_PASS ?? "";
  if (lrU && lrP) out.push({ name: "lr", auth: basic(lrU, lrP) });
  const pU = (process.env.PARTNER_ECONT_USER ?? "").trim(), pP = process.env.PARTNER_ECONT_PASS ?? "";
  if (pU && pP && pU !== lrU) out.push({ name: "partner", auth: basic(pU, pP) });
  return out;
}

async function call<T>(auth: string, method: string, body: unknown): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  try {
    const r = await fetch(`${BASE}.${method}.json`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: auth }, body: JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(25_000),
    });
    const d = (await r.json().catch(() => null)) as (T & { type?: string; message?: string }) | null;
    if (!r.ok || !d || (typeof d.type === "string" && /^Ex/.test(d.type))) return { ok: false, error: `${r.status} ${String(d?.message ?? d?.type ?? "").slice(0, 200)}` };
    return { ok: true, data: d };
  } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
}

const pick = (x: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.filter((k) => k in x).map((k) => [k, x[k]]));

export async function GET(req: Request) {
  const me = await getAdminSession();
  if (me?.role !== "owner") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const u = new URL(req.url);
  const from = /^\d{4}-\d{2}-\d{2}$/.test(u.searchParams.get("from") ?? "") ? String(u.searchParams.get("from")) : "2026-11-26";
  const to = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const accs = accounts();
  const errors: string[] = [];
  const rows: Record<string, unknown>[] = [];
  let sampleKeys: string[] = [];
  for (const a of accs) {
    const list: Record<string, unknown>[] = [];
    for (let page = 1; page <= 40; page++) {
      const r = await call<{ results?: Record<string, unknown>[]; totalPages?: number }>(a.auth, "getMyAWB", { dateFrom: from, dateTo: to, page, side: "sender" });
      if (!r.ok) { errors.push(`${a.name} getMyAWB p${page}: ${r.error}`); break; }
      list.push(...(r.data.results ?? []));
      if (page >= (r.data.totalPages ?? 1)) break;
    }
    if (list[0] && !sampleKeys.length) sampleKeys = Object.keys(list[0]);
    const nums = [...new Set(list.map((x) => String(x.shipmentNumber ?? "").replace(/\D/g, "")).filter(Boolean))];
    const st = new Map<string, Record<string, unknown>>();
    for (let i = 0; i < nums.length; i += 20) {
      const r = await call<{ shipmentStatuses?: { status?: Record<string, unknown> | null; error?: unknown }[] }>(a.auth, "getShipmentStatuses", { shipmentNumbers: nums.slice(i, i + 20) });
      if (!r.ok) { errors.push(`${a.name} getShipmentStatuses ${i}: ${r.error}`); continue; }
      for (const s of r.data.shipmentStatuses ?? []) if (s.status?.shipmentNumber) st.set(String(s.status.shipmentNumber).replace(/\D/g, ""), s.status);
    }
    for (const x of list) {
      const num = String(x.shipmentNumber ?? "").replace(/\D/g, "");
      const s = st.get(num) ?? {};
      const ev = (Array.isArray(s.trackingEvents) ? s.trackingEvents : []) as { destinationType?: string; officeName?: string; time?: number }[];
      const rc = (s.receiverClient ?? {}) as { name?: unknown; phones?: unknown[] };
      rows.push({
        account: a.name, num,
        my: pick(x, ["receiverName", "receiverPhone", "cdAmount", "createdDate", "status", "senderName", "receiverOfficeCode", "receiverCity", "packCount", "weight", "description"]),
        st: {
          short: s.shortDeliveryStatus ?? null, shortEn: s.shortDeliveryStatusEn ?? null, sendTime: s.sendTime ?? null, deliveryTime: s.deliveryTime ?? null,
          cdCollectedTime: s.cdCollectedTime ?? null, cdAmount: s.cdAmount ?? null, returnShipmentNumber: s.returnShipmentNumber ?? null, createdTime: s.createdTime ?? null,
          receiverName: rc.name ?? null, receiverPhone: rc.phones?.[0] ?? null,
          senderName: ((s.senderClient ?? {}) as { name?: unknown }).name ?? null,
          events: ev.map((e) => `${e.destinationType ?? ""}@${e.officeName ?? ""}@${e.time ? new Date(e.time).toISOString().slice(0, 16) : ""}`),
        },
      });
    }
  }
  return NextResponse.json({ checkedAt: new Date().toISOString(), from, to, accounts: accs.map((a) => a.name), sampleKeys, errors, count: rows.length, rows }, { headers: { "Cache-Control": "no-store" } });
}
