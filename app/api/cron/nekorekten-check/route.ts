// Nekorekten.com check of every order "Нова · за обаждане" (owner 07.12.2026). Every 10 min (vercel.json), a few phones per run,
// within today's quota - see checkCallList in lib/nekorekten.ts. READ-ONLY towards Nekorekten: searches only, never a report.
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { cronAuthorized } from "@/lib/cron-auth";
import { checkCallList } from "@/lib/nekorekten";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  if (!cronAuthorized(req.headers.get("authorization"))) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  try {
    const r = await checkCallList(supabaseAdmin());
    console.log("[nekorekten-check]", JSON.stringify(r));
    return NextResponse.json({ ok: true, ...r }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("[nekorekten-check] failed:", e);
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
