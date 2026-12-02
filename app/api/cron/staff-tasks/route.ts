// "Задачи за теб" (owner, 03.12.2026): every 30 min (vercel.json). The e-mails to Коко / Деивид at their times, the escalation of tasks
// left undone to the owner's Telegram group, the "Неизпълнени задачи" line for the 18:00 summary (lib/staff-tasks.ts has the rules).
// Reads the shipment guard's stored problems; never touches orders or Econt.
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { cronAuthorized } from "@/lib/cron-auth";
import { runStaffTasks } from "@/lib/staff-tasks-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  if (!cronAuthorized(req.headers.get("authorization"))) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  try {
    const r = await runStaffTasks(supabaseAdmin());
    console.log("[staff-tasks]", JSON.stringify(r));
    return NextResponse.json({ ok: true, ...r }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("[staff-tasks] failed:", e);
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
