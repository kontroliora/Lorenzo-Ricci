import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { refreshAllStockPages } from "@/lib/stock-pages";
import { isOwner } from "@/lib/admin-auth";

// Owner only, checked HERE (01.12.2026), not just by the middleware: the stock of the shop is never set by another role.
const ownerOnly = () => NextResponse.json({ error: "Forbidden" }, { status: 403 });

// Unified inventory (decrement model): wallet_inventory is the single source of
// truth for EVERY product (watches, jewellery, leather). The number here is the
// free-to-sell count. Editing it sets the free-to-sell baseline directly.
export async function GET() {
  if (!(await isOwner())) return ownerOnly();
  const { data, error } = await supabaseAdmin().from("wallet_inventory").select("slug, stock");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const inventory: Record<string, number> = {};
  for (const r of (data ?? []) as { slug: string; stock: number }[]) inventory[r.slug] = Number(r.stock);
  return NextResponse.json(inventory);
}

export async function PATCH(req: NextRequest) {
  if (!(await isOwner())) return ownerOnly();
  const body = (await req.json()) as { slug: string; quantity: number; unit_cost?: number | null };
  const { slug, quantity } = body;
  if (!slug || typeof quantity !== "number") {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }
  const qty = Math.max(0, Math.floor(quantity));
  const row: { slug: string; stock: number; unit_cost?: number | null } = { slug, stock: qty };
  if ("unit_cost" in body) row.unit_cost = body.unit_cost;
  let { error } = await supabaseAdmin()
    .from("wallet_inventory")
    .upsert(row, { onConflict: "slug" });
  // Before supabase/finance_settings.sql has added wallet_inventory.unit_cost (42703 = undefined column; PGRST204 = not in the
  // schema cache): save the stock alone, exactly as before - a cost price must never stop a stock change.
  if (error && "unit_cost" in row && (error.code === "42703" || error.code === "PGRST204" || /unit_cost/.test(error.message))) {
    ({ error } = await supabaseAdmin().from("wallet_inventory").upsert({ slug, stock: qty }, { onConflict: "slug" }));
  }
  if (error) {
    console.error("[admin/inventory] wallet_inventory write error:", error.message);
    return NextResponse.json({ ok: false, error: "Наличността не се записа." }, { status: 500 });
  }
  refreshAllStockPages();
  return NextResponse.json({ ok: true, slug, quantity: qty });
}
