import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { refreshAllStockPages } from "@/lib/stock-pages";
import { getAdminSession } from "@/lib/supabase/admin-db";
import { setCount } from "@/lib/inventory-server";

// Owner only, checked HERE (01.12.2026), not just by the middleware: the stock of the shop is never set by another role.
const ownerOnly = () => NextResponse.json({ error: "Forbidden" }, { status: 403 });
async function owner(): Promise<{ email: string } | null> {
  const s = await getAdminSession().catch(() => null);
  return s?.role === "owner" ? { email: s.email ?? "собственик" } : null;
}

// wallet_inventory.stock is the free-to-sell count (decremented at order time). Since 12.12.2026 (owner) it is never typed in
// directly: the owner types what was COUNTED on the shelf and the database sets free-to-sell = counted − units held by open orders
// that have not left yet (inventory_set_count, one transaction under the product's row lock, written to inventory_movements).
export async function GET() {
  if (!(await owner())) return ownerOnly();
  const { data, error } = await supabaseAdmin().from("wallet_inventory").select("slug, stock");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const inventory: Record<string, number> = {};
  for (const r of (data ?? []) as { slug: string; stock: number }[]) inventory[r.slug] = Number(r.stock);
  return NextResponse.json(inventory);
}

/**
 * Body: { slug, counted?: number, unit_cost?: number | null, draftId?: number }
 *   counted   -> the shelf count (draftId: Деивид's sheet row being applied, marked applied)
 *   unit_cost -> the cost price only; the stock is not touched
 */
export async function PATCH(req: NextRequest) {
  const me = await owner();
  if (!me) return ownerOnly();
  const body = (await req.json().catch(() => ({}))) as { slug?: string; counted?: unknown; unit_cost?: number | null; draftId?: unknown };
  const slug = String(body.slug ?? "").trim();
  if (!slug) return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  const sb = supabaseAdmin();

  if ("unit_cost" in body) {
    const { error } = await sb.from("wallet_inventory").update({ unit_cost: body.unit_cost }).eq("slug", slug);
    if (error && !/unit_cost/.test(error.message)) return NextResponse.json({ ok: false, error: "Себестойността не се записа." }, { status: 500 });
  }

  if (body.counted !== undefined) {
    const counted = Math.floor(Number(body.counted));
    if (!Number.isFinite(counted) || counted < 0 || counted > 99999) return NextResponse.json({ ok: false, error: "Преброеното трябва да е 0 или повече." }, { status: 400 });
    const draftId = Number(body.draftId) || null;
    try {
      const res = await setCount(sb, slug, counted, me.email, draftId ? "от листа за преброяване" : null);
      if (draftId) await sb.from("inventory_count_drafts").update({ applied_at: new Date().toISOString(), applied_by: me.email }).eq("id", draftId).is("applied_at", null);
      refreshAllStockPages();
      return NextResponse.json({ ok: true, ...res });
    } catch (e) {
      console.error("[admin/inventory] count failed:", e instanceof Error ? e.message : e);
      return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "Преброяването не се записа." }, { status: 500 });
    }
  }
  return NextResponse.json({ ok: true, slug });
}
