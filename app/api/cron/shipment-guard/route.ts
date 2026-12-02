// "Пазач на пратките" (owner, 02.12.2026): every hour, 08:00-20:00 Sofia (vercel.json "0 5-18 * * *" = 07-20 in winter, 08-21 in
// summer; lib/shipment-guard.ts inHours drops the hour outside 08-20). READ-ONLY towards orders and Econt; Telegram to the owner only.
// ?dry=1: nothing written, nothing sent (the problems + the messages it would send).
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { cronAuthorized } from "@/lib/cron-auth";
import { runShipmentGuard } from "@/lib/shipment-guard-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  if (!cronAuthorized(req.headers.get("authorization"))) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const dry = req.nextUrl.searchParams.get("dry") === "1";
  // HOLD (02.12.2026): Telegram off until the first live results are checked with the owner; the list is still refreshed.
  const hold = (process.env.SHIPMENT_GUARD_SEND ?? "") !== "1";
  const r = await runShipmentGuard(supabaseAdmin(), dry ? "dry" : hold ? "refresh" : "cron");
  return NextResponse.json(r, { status: r.ok ? 200 : 500, headers: { "Cache-Control": "no-store" } });
}
