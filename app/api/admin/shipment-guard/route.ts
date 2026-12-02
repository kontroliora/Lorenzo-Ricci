// "Пазач на пратките", owner only: a DRY run (nothing written, nothing sent) - the problems found right now + the Telegram text the
// cron would send at this hour. ?digest=1 shows the 09:00 / 18:00 summary as well.
import { NextRequest, NextResponse } from "next/server";
import { getAdminSession } from "@/lib/supabase/admin-db";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { runShipmentGuard } from "@/lib/shipment-guard-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(req: NextRequest) {
  const me = await getAdminSession().catch(() => null);
  if (me?.role !== "owner") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const digest = req.nextUrl.searchParams.get("digest") === "1";
  const r = await runShipmentGuard(supabaseAdmin(), "dry", { digest: digest || undefined });
  return NextResponse.json(r, { status: r.ok ? 200 : 500, headers: { "Cache-Control": "no-store" } });
}
