// Авто-потвърждение (owner 07.12.2026): every 5 min (vercel.json). Picks up new orders the new-order step never reached, retries the
// Nekorekten check of 'checking' ones (30 min, then manual), and confirms the due 'pending' ones through the panel's own confirmation
// (lib/auto-confirm.ts runAutoConfirm -> lib/order-confirm.ts confirmOrderCore -> the Econt label with all its rules).
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { cronAuthorized } from "@/lib/cron-auth";
import { runAutoConfirm } from "@/lib/auto-confirm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  if (!cronAuthorized(req.headers.get("authorization"))) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  try {
    const r = await runAutoConfirm(supabaseAdmin());
    console.log("[auto-confirm]", JSON.stringify(r));
    return NextResponse.json({ ok: true, ...r }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("[auto-confirm] failed:", e);
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
