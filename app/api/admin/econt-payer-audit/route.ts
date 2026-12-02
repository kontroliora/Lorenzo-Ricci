import { NextResponse } from "next/server";
import { getAdminSession } from "@/lib/supabase/admin-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// TEMPORARY (owner, 02.12.2026): READ-ONLY. Today's Econt waybills of our account with who pays the delivery and the COD
// (getMyAWB + getShipmentStatuses). No database access, no create / update / cancel call. Remove right after use.
const BASE = "https://ee.econt.com/services/Shipments/ShipmentService";

async function call(auth: string, method: string, body: unknown): Promise<Record<string, unknown> | string> {
  try {
    const r = await fetch(`${BASE}.${method}.json`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: auth }, body: JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(25_000) });
    const d = (await r.json().catch(() => null)) as Record<string, unknown> | null;
    if (!r.ok || !d || (typeof d.type === "string" && /^Ex/.test(d.type))) return `${r.status} ${String(d?.message ?? d?.type ?? "").slice(0, 200)}`;
    return d;
  } catch (e) { return e instanceof Error ? e.message : String(e); }
}

export async function GET(req: Request) {
  const me = await getAdminSession();
  if (me?.role !== "owner") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const u = (process.env.ECONT_USER ?? "").trim(), p = process.env.ECONT_PASS ?? "";
  if (!u || !p) return NextResponse.json({ error: "no ECONT_USER" }, { status: 500 });
  const auth = "Basic " + Buffer.from(`${u}:${p}`).toString("base64");
  const from = new URL(req.url).searchParams.get("from") ?? "2026-12-02";
  const to = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const errors: string[] = [];
  const list: Record<string, unknown>[] = [];
  for (let page = 1; page <= 40; page++) {
    const d = await call(auth, "getMyAWB", { dateFrom: from, dateTo: to, page, side: "sender" });
    if (typeof d === "string") { errors.push(`getMyAWB p${page}: ${d}`); break; }
    list.push(...((d.results as Record<string, unknown>[]) ?? []));
    if (page >= (Number(d.totalPages) || 1)) break;
  }
  const nums = [...new Set(list.map((x) => String(x.shipmentNumber ?? "").replace(/\D/g, "")).filter(Boolean))];
  const st: Record<string, Record<string, unknown>> = {};
  for (let i = 0; i < nums.length; i += 20) {
    const d = await call(auth, "getShipmentStatuses", { shipmentNumbers: nums.slice(i, i + 20) });
    if (typeof d === "string") { errors.push(`statuses ${i}: ${d}`); continue; }
    for (const s of (d.shipmentStatuses as { status?: Record<string, unknown> }[]) ?? []) {
      const x = s.status; if (!x?.shipmentNumber) continue;
      const keep: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(x)) if (/pay|due|price|amount|cd|services|payer|currency|created|sendTime|shortDeliveryStatus$/i.test(k)) keep[k] = v;
      st[String(x.shipmentNumber).replace(/\D/g, "")] = keep;
    }
  }
  return NextResponse.json({ checkedAt: new Date().toISOString(), from, errors, count: list.length, awb: list, st }, { headers: { "Cache-Control": "no-store" } });
}
