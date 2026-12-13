// Owner only: run the Econt money sync now (GET ?run=1, optional &limit=) or see how far it is (GET). READ ONLY towards Econt.
import { NextRequest, NextResponse } from "next/server";
import { getAdminSession } from "@/lib/supabase/admin-db";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { syncEcontMoney, readEcontMoney } from "@/lib/econt-money";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const me = await getAdminSession().catch(() => null);
  if (me?.role !== "owner") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const sb = supabaseAdmin();
  if (req.nextUrl.searchParams.get("run") === "1") {
    const limit = Number(req.nextUrl.searchParams.get("limit")) || undefined;
    return NextResponse.json(await syncEcontMoney(sb, { limit }), { headers: { "Cache-Control": "no-store" } });
  }
  const rows = await readEcontMoney(sb);
  if (!rows) return NextResponse.json({ ok: false, error: "econt_money няма (пусни supabase/econt_money.sql)" });
  const sample = req.nextUrl.searchParams.get("sample") === "1" ? rows.slice(0, 15) : undefined;
  return NextResponse.json({ ok: true, rows: rows.length, final: rows.filter((r) => r.final).length, returns: rows.filter((r) => r.kind === "return").length,
    paid: rows.filter((r) => r.cod_paid_at).length, sample }, { headers: { "Cache-Control": "no-store" } });
}
