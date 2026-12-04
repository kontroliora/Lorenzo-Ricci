// Morning label check (owner 04.12.2026, rule 3): every day 07:00 Sofia (vercel.json, 05:00 UTC). Reads back from Econt every label of
// the last 24 h and e-mails the owner only when one is wrong (lib/label-check.ts). Read-only towards Econt and the orders.
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { cronAuthorized } from "@/lib/cron-auth";
import { runLabelCheck } from "@/lib/label-check";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(req: NextRequest) {
  if (!cronAuthorized(req.headers.get("authorization"))) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  try {
    const r = await runLabelCheck(supabaseAdmin(), { send: req.nextUrl.searchParams.get("dry") !== "1" });
    console.log("[label-check]", JSON.stringify({ checked: r.checked, issues: r.issues.length, outside: r.outside.length, mailed: r.mailed }));
    return NextResponse.json({ ok: true, ...r }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("[label-check] failed:", e);
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
