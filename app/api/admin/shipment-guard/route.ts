// "Пазач на пратките", owner only: a DRY run (nothing written, nothing sent) - the problems found right now + the Telegram text the
// cron would send at this hour. ?digest=1 shows the 09:00 / 18:00 summary as well.
import { NextRequest, NextResponse } from "next/server";
import { getAdminSession } from "@/lib/supabase/admin-db";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { runShipmentGuard, rawSample, scanDay } from "@/lib/shipment-guard-server";
import { getRawStatuses } from "@/lib/econt";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const me = await getAdminSession().catch(() => null);
  if (me?.role !== "owner") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  // ?st=n1,n2: Econt getShipmentStatuses for those numbers (COD-related fields only, no names / phones / addresses)
  const stq = req.nextUrl.searchParams.get("st");
  if (stq) {
    const nums = stq.split(",").map((x) => x.replace(/\D/g, "")).filter(Boolean).slice(0, 60);
    const m = await getRawStatuses(nums, "lorenzo-ricci");
    const out = nums.map((n) => {
      const x = m.get(n) as Record<string, unknown> | undefined;
      if (!x) return { n, found: false };
      const services = (x.services as { type?: string; count?: number; paymentSide?: string }[] | undefined) ?? [];
      return { n, found: true, short: x.shortDeliveryStatus, sendTime: x.sendTime, deliveryTime: x.deliveryTime, senderOffice: x.senderOfficeCode,
        cdCollectedAmount: x.cdCollectedAmount, cdCollectedTime: x.cdCollectedTime, cdPaidAmount: x.cdPaidAmount, totalPrice: x.totalPrice,
        senderDue: x.senderDueAmount, receiverDue: x.receiverDueAmount, services: services.map((s) => `${s.type}:${s.count}:${s.paymentSide}`),
        prev: x.previousShipmentNumber, next: x.nextShipments, desc: x.shipmentDescription, edition: x.shipmentEdition };
    });
    return NextResponse.json(out, { headers: { "Cache-Control": "no-store" } });
  }
  // ?scan=YYYY-MM-DD&p=phone1,phone2: READ-ONLY, every waybill of that day (all pages) whose receiver phone ends in one of the given
  // 8-digit cores - for checking single cases by hand (owner, 02.12.2026).
  const scan = req.nextUrl.searchParams.get("scan");
  if (scan && /^\d{4}-\d{2}-\d{2}$/.test(scan)) {
    const cores = (req.nextUrl.searchParams.get("p") ?? "").split(",").map((x) => x.replace(/\D/g, "").slice(-8)).filter((x) => x.length === 8).slice(0, 60);
    return NextResponse.json(await scanDay(scan, cores), { headers: { "Cache-Control": "no-store" } });
  }
  const raw = req.nextUrl.searchParams.get("raw");
  if (raw && /^\d{4}-\d{2}-\d{2}$/.test(raw)) return NextResponse.json(await rawSample(raw, req.nextUrl.searchParams.get("awb")), { headers: { "Cache-Control": "no-store" } });
  const digest = req.nextUrl.searchParams.get("digest") === "1";
  const r = await runShipmentGuard(supabaseAdmin(), "dry", { digest: digest || undefined });
  return NextResponse.json(r, { status: r.ok ? 200 : 500, headers: { "Cache-Control": "no-store" } });
}
