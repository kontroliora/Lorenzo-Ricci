// The merged label PDF of "Принтирай" (02.12.2026): a real link, opened in the same tab, so phones show / save it (no pop-up, no
// base64 through a server action). The group comes from the SESSION (Коко / Деивид: always their own; only the owner may pass g),
// and every parcel id is re-checked against it in lib/ship-today.ts. The middleware lets fulfillment users reach this path.
import { NextRequest, NextResponse } from "next/server";
import { adminDb, getAdminSession } from "@/lib/supabase/admin-db";
import { senderGroupOfStaff, staffGroupOf } from "@/lib/staff-scope";
import { shipLabelsPdf, type ShipGroup } from "@/lib/ship-today";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const text = (msg: string, status: number) =>
  new NextResponse(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><body style="font:18px system-ui;padding:24px">${msg}<p><a href="/lr-panel-v8m3q/orders?status=to_fulfil">← Назад към „За изпълнение“</a></p>`, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });

export async function GET(req: NextRequest) {
  const s = await getAdminSession();
  if (!s) return text("Нямате достъп. Влезте отново.", 401);
  const asked = req.nextUrl.searchParams.get("g");
  const group: ShipGroup = s.role === "owner" ? (asked === "womens_jewelry" ? "womens_jewelry" : "main")
    : s.role === "fulfillment" ? senderGroupOfStaff(staffGroupOf(s.shipGroup)) : "main";
  const ids = String(req.nextUrl.searchParams.get("ids") ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 200);
  if (!ids.length) return text("Няма избрани етикети.", 400);
  const { pdf, failed, included } = await shipLabelsPdf(await adminDb(), group, ids);
  // every label that did not come back goes to the Vercel log with its reason (Econt's status / not a PDF / time-out / unreadable)
  for (const f of failed) console.error("[labels-pdf] label failed", JSON.stringify({ who: s.email, role: s.role, group, parcel: f.id, awb: f.number, reason: f.reason }));
  if (!pdf) return text(failed.length ? `Етикетът не се отвори: ${failed.map((f) => `№ ${f.number}: ${f.reason}`).join("; ")}. Опитай пак след минута.` : "Няма етикети за тези пратки.", 502);
  const day = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Sofia" });
  return new NextResponse(Buffer.from(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="etiketi-${day}.pdf"`,
      "Cache-Control": "private, no-store",
      // the screen marks printed only the parcels that are in the file, and shows the others red with the reason
      "X-Included-Parcels": included.join(","),
      ...(failed.length ? { "X-Failed-Parcels": encodeURIComponent(JSON.stringify(failed)) } : {}),
    },
  });
}
