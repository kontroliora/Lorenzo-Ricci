import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { noStore, requirePartner } from "@/lib/partner/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// His bell (lib/partner/cancel-notify.ts writes the rows). Only HIS rows: the table is closed to anon / authenticated (RLS, no
// policies), so the service role reads it here, always filtered by the e-mail of the signed-in partner.
export type PartnerNotification = { id: number; orderRef: string | null; type: string; title: string; body: string; read: boolean; createdAt: string };

export async function GET(req: NextRequest) {
  const p = await requirePartner(req);
  if (p instanceof NextResponse) return p;
  const sb = supabaseAdmin();
  const [list, unread] = await Promise.all([
    sb.from("partner_notifications").select("id, order_ref, type, title, body, read_at, created_at").eq("partner_email", p.email)
      .order("created_at", { ascending: false }).limit(30),
    sb.from("partner_notifications").select("id", { count: "exact", head: true }).eq("partner_email", p.email).is("read_at", null),
  ]);
  if (list.error) {
    console.error("[partner] notifications failed:", list.error.message);
    return NextResponse.json({ items: [], unread: 0 }, { headers: noStore });   // the panel works without the bell
  }
  const items: PartnerNotification[] = (list.data ?? []).map((r) => ({
    id: Number(r.id), orderRef: r.order_ref ?? null, type: String(r.type ?? ""), title: String(r.title ?? ""), body: String(r.body ?? ""),
    read: !!r.read_at, createdAt: String(r.created_at ?? ""),
  }));
  return NextResponse.json({ items, unread: unread.count ?? 0 }, { headers: noStore });
}

/** { id } marks one as read, { all: true } marks every one of his. */
export async function POST(req: NextRequest) {
  const p = await requirePartner(req);
  if (p instanceof NextResponse) return p;
  const body = (await req.json().catch(() => null)) as { id?: unknown; all?: unknown } | null;
  const sb = supabaseAdmin();
  let q = sb.from("partner_notifications").update({ read_at: new Date().toISOString() }).eq("partner_email", p.email).is("read_at", null);
  if (body?.all === true) { /* all of his */ }
  else if (typeof body?.id === "number" && Number.isInteger(body.id)) q = q.eq("id", body.id);
  else return NextResponse.json({ error: "Bad request" }, { status: 400, headers: noStore });
  const { error } = await q;
  if (error) { console.error("[partner] notification read failed:", error.message); return NextResponse.json({ error: "Грешка" }, { status: 500, headers: noStore }); }
  return NextResponse.json({ ok: true }, { headers: noStore });
}
