// Vercel Cron: реалните пари от Еконт (owner, 13.12.2026). Reads getShipmentStatuses for LR waybills that are not final yet and
// stores the COD collected / paid out and Econt's own charges in econt_money. READ ONLY towards Econt and orders.
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { syncEcontMoney } from "@/lib/econt-money";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const cronSecret = (process.env.CRON_SECRET ?? "").trim();
  const auth = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!cronSecret || auth !== cronSecret) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  try {
    const r = await syncEcontMoney(supabaseAdmin());
    console.log("[EcontMoney]", JSON.stringify(r));
    return NextResponse.json(r, { status: r.ok ? 200 : 500 });
  } catch (e) {
    console.error("[EcontMoney] error:", e);
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
  }
}
