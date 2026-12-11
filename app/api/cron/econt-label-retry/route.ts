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
    // the morning label check (owner rule 3, 04.12; back 11.12.2026 - its own cron was dropped for Vercel's cron limit): the first run
    // after 07:00 Sofia each day reads every label of the last 24 h back from Econt (payer, COD, SMS, sender) and e-mails the owner
    // ONLY when something is wrong.
    if (!(id > 0)) {
      const sb = supabaseAdmin();
      const sofia = (t: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Sofia", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false }).formatToParts(new Date(t)).reduce((m, x) => ({ ...m, [x.type]: x.value }), {} as Record<string, string>);
      const n = sofia(Date.now());
      const { data: last } = await sb.from("health_status").select("checked_at").eq("key", "_label_check").maybeSingle();
      const lastDay = last ? (({ year, month, day }) => `${year}-${month}-${day}`)(sofia(Date.parse(String((last as { checked_at: string }).checked_at)))) : "";
      if (Number(n.hour) >= 7 && lastDay !== `${n.year}-${n.month}-${n.day}`) await runLabelCheck(sb).catch((e) => console.error("[econt-label-retry] label-check", e));
    }
    console.log("[econt-label-retry]", JSON.stringify(r));
    return NextResponse.json({ ok: true, ...r }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("[econt-label-retry] failed:", e);
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
