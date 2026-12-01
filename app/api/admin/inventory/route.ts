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
  const { slug, quantity } = (await req.json()) as { slug: string; quantity: number };
  if (!slug || typeof quantity !== "number") {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }
  const qty = Math.max(0, Math.floor(quantity));
  const { error } = await supabaseAdmin()
    .from("wallet_inventory")
    .upsert({ slug, stock: qty }, { onConflict: "slug" });
  if (error) {
    console.error("[admin/inventory] wallet_inventory write error:", error.message);
    return NextResponse.json({ ok: false, error: "Наличността не се записа." }, { status: 500 });
  }
  refreshAllStockPages();
  return NextResponse.json({ ok: true, slug, quantity: qty });
}
