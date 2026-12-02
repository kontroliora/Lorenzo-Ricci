import { NextRequest, NextResponse } from "next/server";
import { getAdminSession } from "@/lib/supabase/admin-db";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { getEcontAuth, getRawStatuses } from "@/lib/econt";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

// TEMPORARY (owner, 02.12.2026): annul the never-accepted DUPLICATE waybills the shipment guard found. Owner session only.
// GET ?n=a,b,c = check only. POST {numbers, confirm:true} = annul. Every number is refused unless: it is NOT used by any order or parcel
// in the panel (tracking_number / econt_shipment_number), and Econt has NOT accepted it (no sendTime, "Awaiting delivery to Econt").
// Remove right after use.
const BASE = "https://ee.econt.com/services/Shipments/LabelService.deleteLabels.json";

async function check(nums: string[]) {
  const sb = supabaseAdmin();
  const list = nums.join(",");
  const used = new Map<string, string>();
  const o = await sb.from("orders").select("order_ref, tracking_number, econt_shipment_number").or(`tracking_number.in.(${list}),econt_shipment_number.in.(${list})`);
  const s = await sb.from("order_shipments").select("order_id, tracking_number, econt_shipment_number").or(`tracking_number.in.(${list}),econt_shipment_number.in.(${list})`);
  if (o.error || s.error) throw new Error(o.error?.message ?? s.error?.message);
  for (const r of o.data ?? []) for (const n of [r.tracking_number, r.econt_shipment_number]) if (n) used.set(String(n).replace(/\D/g, ""), `поръчка ${r.order_ref}`);
  for (const r of s.data ?? []) for (const n of [r.tracking_number, r.econt_shipment_number]) if (n) used.set(String(n).replace(/\D/g, ""), used.get(String(n).replace(/\D/g, "")) ?? `пратка на поръчка #${r.order_id}`);
  const st = await getRawStatuses(nums, "lorenzo-ricci");
  return nums.map((n) => {
    const x = st.get(n) as { sendTime?: number | null; shortDeliveryStatus?: string | null } | undefined;
    const why = used.has(n) ? `закачена в панела (${used.get(n)})` : !x ? "Еконт не я намира" : x.sendTime != null ? `приета от Еконт (${x.shortDeliveryStatus})` : !/awaiting|очаква/i.test(String(x.shortDeliveryStatus ?? "")) ? `статус ${x.shortDeliveryStatus}` : null;
    return { n, status: x?.shortDeliveryStatus ?? null, ok: !why, why };
  });
}

const numsOf = (v: unknown) => [...new Set((Array.isArray(v) ? v : String(v ?? "").split(",")).map((x) => String(x).replace(/\D/g, "")).filter((x) => /^\d{10,14}$/.test(x)))].slice(0, 60);

export async function GET(req: NextRequest) {
  if ((await getAdminSession().catch(() => null))?.role !== "owner") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  return NextResponse.json(await check(numsOf(req.nextUrl.searchParams.get("n"))), { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  if ((await getAdminSession().catch(() => null))?.role !== "owner") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const body = (await req.json().catch(() => ({}))) as { numbers?: unknown; confirm?: boolean };
  const res = await check(numsOf(body.numbers));
  if (!body.confirm) return NextResponse.json(res);
  const auth = getEcontAuth("lorenzo-ricci");
  const out = [];
  for (const r of res) {
    if (!r.ok) { out.push({ ...r, annulled: false }); continue; }
    try {
      const x = await fetch(BASE, { method: "POST", headers: { "Content-Type": "application/json", Authorization: auth.header }, body: JSON.stringify({ shipmentNumbers: [r.n] }), cache: "no-store", signal: AbortSignal.timeout(25_000) });
      const d = (await x.json().catch(() => null)) as { results?: { shipmentNum?: string; error?: { message?: string } | null }[]; message?: string } | null;
      const one = d?.results?.find((y) => String(y.shipmentNum) === r.n) ?? d?.results?.[0];
      out.push({ ...r, annulled: !!one && !one.error, error: one?.error?.message ?? (one ? null : String(d?.message ?? `HTTP ${x.status}`)) });
    } catch (e) { out.push({ ...r, annulled: false, error: e instanceof Error ? e.message : String(e) }); }
  }
  console.log("[econt-annul]", JSON.stringify(out.map((o) => ({ n: o.n, annulled: o.annulled, why: o.why, error: (o as { error?: string | null }).error }))));
  return NextResponse.json(out);
}
