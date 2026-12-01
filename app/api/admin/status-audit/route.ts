import { NextResponse } from "next/server";
import { getAdminSession } from "@/lib/supabase/admin-db";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { analyzeShipment, getRawStatusesFor } from "@/lib/econt";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

// TEMPORARY (owner, 02.12.2026), READ-ONLY: every order still "shipped" in the panel, asked fresh at Econt (20 per call), to find
// the ones Econt says were delivered / are going back but the panel never moved (the 50-per-call bug). Changes nothing. Remove after.
export async function GET() {
  const me = await getAdminSession();
  if (me?.role !== "owner") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const sb = supabaseAdmin();
  const { data, error } = await sb.from("orders").select("id, order_ref, name, phone, status, tracking_number, source_site, total, payment_method, created_at")
    .eq("status", "shipped").eq("is_international", false).not("tracking_number", "is", null).limit(3000);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const rows = data ?? [];
  const raw = await getRawStatusesFor(rows);
  const out = { shipped: rows.length, answered: 0, noAnswer: [] as string[], malformed: [] as string[], delivered: [] as unknown[], returning: [] as unknown[] };
  for (const o of rows) {
    const awb = String(o.tracking_number).replace(/\s+/g, "");
    const r = raw.get(awb);
    if (!r) { (/^\d{10,14}$/.test(awb.replace(/\D/g, "")) && /^[\d.\s-]+$/.test(awb) ? out.noAnswer : out.malformed).push(`${o.order_ref}:${awb}`); continue; }
    out.answered++;
    const a = analyzeShipment(r);
    const row = { ref: o.order_ref, name: o.name, awb, created: String(o.created_at).slice(0, 10), cod: o.payment_method === "card" ? 0 : Number(o.total) || 0, short: (r as { shortDeliveryStatusEn?: string }).shortDeliveryStatusEn ?? null };
    if (a.delivered) out.delivered.push(row);
    else if (a.returning) out.returning.push(row);
  }
  return NextResponse.json(out, { headers: { "Cache-Control": "no-store" } });
}
