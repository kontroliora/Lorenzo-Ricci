// Automatic label retries (owner, 04.12.2026), lib/econt-shipping.ts retryLabelsAuto:
//  - every 30 min (vercel.json): "Приемът е временно преустановен" again every 2 h for 24 h; an auto-label stopped by a deploy that
//    the 30 s call below missed;
//  - ?shipment=ID: the 30 s call an OLD build makes after "панелът се обнови точно тогава" (it reaches the newest build here).
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { cronAuthorized } from "@/lib/cron-auth";
import { editCodPayoutToBank, probePregledEditions, retryLabelsAuto, returnAutoReleased, smsDiag, npPayoutDiag } from "@/lib/econt-shipping";
import { runLabelCheck } from "@/lib/label-check";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  if (!cronAuthorized(req.headers.get("authorization"))) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const id = Number(req.nextUrl.searchParams.get("shipment") ?? "");
  try {
    // once (owner 07.12.2026 evening): the 07.12 auto-released orders not taken by Econt go back to "За обаждане" (labels stay)
    if (!(id > 0)) await returnAutoReleased(supabaseAdmin()).catch((e) => console.error("[econt-label-retry] auto return", e));
    const r = await retryLabelsAuto(supabaseAdmin(), Number.isInteger(id) && id > 0 ? { shipmentId: id } : {});
    // once, read-only (04.12.2026): which editions Econt allows on the shipments already on their way without Преглед / Тест
    if (!(id > 0)) await probePregledEditions(supabaseAdmin()).catch((e) => console.error("[econt-label-retry] probe", e));
    // owner 07.12.2026: pre-agreement COD parcels on their way -> bank payout (one probe first, see lib/econt-shipping.ts)
    if (!(id > 0)) await editCodPayoutToBank(supabaseAdmin()).catch((e) => console.error("[econt-label-retry] np bank edit", e));
    // once, read-only (07.12.2026): what Econt really has on the labels the SMS run updated
    if (!(id > 0)) await smsDiag(supabaseAdmin()).catch((e) => console.error("[econt-label-retry] sms diag", e));
    // once, read-only (11.12.2026): bank payout templates + what Econt holds on every panel label since 04.12 (_np_diag)
    if (!(id > 0)) await npPayoutDiag(supabaseAdmin()).catch((e) => console.error("[econt-label-retry] np diag", e));
    // once (04.12.2026): the morning label check as a DRY run (no e-mail), so its answer can be checked before the first 07:00 run
    if (!(id > 0)) {
      const sb = supabaseAdmin();
      const { data: dry } = await sb.from("health_status").select("key").eq("key", "_label_check").maybeSingle();
      if (!dry) await runLabelCheck(sb, { send: false }).catch((e) => console.error("[econt-label-retry] label-check dry run", e));
    }
    console.log("[econt-label-retry]", JSON.stringify(r));
    return NextResponse.json({ ok: true, ...r }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("[econt-label-retry] failed:", e);
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
