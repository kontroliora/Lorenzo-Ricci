import { AdminNav } from "@/components/admin/AdminNav";
import { allProducts } from "@/lib/products";
import { getShelfReservedMap, getOpenCountDrafts } from "@/lib/inventory-server";
import { getAdminSession } from "@/lib/supabase/admin-db";
import { whoName } from "@/lib/admin-names";
import { InventoryTabs } from "./InventoryTabs";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { getPriceOverrides, applyOverrides } from "@/lib/price-overrides";
import { InventoryTable, type InventoryRow } from "./InventoryTable";
import { logout } from "../actions";

export const dynamic = "force-dynamic";

// wallet_inventory with the cost price (supabase/finance_settings.sql). Before that SQL the column does not exist and the whole
// select would fail - then the page reads slug + stock exactly as before and the "€себест." field stays hidden.
type InvRow = { slug: string; stock: number; unit_cost?: number | null; counted?: number | null; counted_at?: string | null; counted_by?: string | null };
async function readInventory(): Promise<{ data: InvRow[] | null; costEnabled: boolean }> {
  // "*": counted / counted_at / counted_by exist once supabase/inventory_movements.sql has run, unit_cost once finance_settings.sql has
  const all = await supabaseAdmin().from("wallet_inventory").select("*");
  if (!all.error) return { data: all.data as never, costEnabled: (all.data ?? []).some((r) => "unit_cost" in (r as object)) || !(all.data ?? []).length };
  const withCost = await supabaseAdmin().from("wallet_inventory").select("slug, stock, unit_cost");
  if (!withCost.error) return { data: withCost.data as never, costEnabled: true };
  const plain = await supabaseAdmin().from("wallet_inventory").select("slug, stock");
  return { data: plain.data as never, costEnabled: false };
}

export default async function AdminInventoryPage() {
  // Owner 12.12.2026: wallet_inventory.stock is the FREE-TO-SELL count (taken at order time, back on cancel / "На рафта"). It is
  // never typed in any more: the owner types what is COUNTED on the shelf and the database sets free-to-sell = counted − "Запазено"
  // (units of open orders - new / confirmed / card payment pending - still on the shelf). Every change is in the История tab.
  // A product with no row is sold WITHOUT a cap (reserve_wallet_stock skips it) — the table flags it; a count creates the row.
  const me = await getAdminSession().catch(() => null);
  const isOwner = me?.role === "owner";
  const [{ data, costEnabled }, reserved, overrides, drafts] = await Promise.all([
    readInventory(),
    getShelfReservedMap(supabaseAdmin()),
    getPriceOverrides(),
    getOpenCountDrafts(supabaseAdmin()),
  ]);
  const dbStock = new Map((data ?? []).map((r) => [r.slug as string, Number(r.stock)]));
  const dbCost  = new Map((data ?? []).map((r) => [r.slug as string, (r as { unit_cost?: number | null }).unit_cost ?? null]));
  const dbCount = new Map((data ?? []).map((r) => [r.slug as string, r]));
  // allProducts: hidden products (prepared ahead of launch) are listed too, so their stock can be entered before they go live.
  const catalog = applyOverrides(allProducts, overrides);

  const rows: InventoryRow[] = catalog.map((p) => {
    const stock = dbStock.get(p.slug) ?? 0;
    return {
      slug:          p.slug,
      name:          p.hidden ? `${p.name} (скрит - не е в магазина)` : p.name,
      sku:           p.sku,
      category:      p.category,
      coverSrc:      p.coverImage.src,
      coverAlt:      p.coverImage.alt,
      stock,
      reserved:      reserved[p.slug] ?? 0,
      available:     stock,
      tracked:       dbStock.has(p.slug),
      forSale:       p.inStock,
      price:         p.price,
      originalPrice: p.originalPrice,
      unit_cost:     dbCost.get(p.slug) ?? null,
      counted:       dbCount.get(p.slug)?.counted ?? null,
      countedAt:     dbCount.get(p.slug)?.counted_at ?? null,
      countedBy:     dbCount.get(p.slug)?.counted_by ? whoName(dbCount.get(p.slug)?.counted_by) : null,
      draft:         drafts[p.slug] ? { id: drafts[p.slug].id, counted: drafts[p.slug].counted, by: whoName(drafts[p.slug].counted_by), at: drafts[p.slug].created_at } : null,
    };
  });

  const totalProducts = rows.length;
  const outOfStock    = rows.filter((r) => r.available === 0).length;
  const lowStock      = rows.filter((r) => r.available > 0 && r.available <= 5).length;

  return (
    <div className="min-h-screen bg-[#0a0e1f] text-white">
      {/* Header */}
      <header className="border-b border-white/8 px-6 py-4">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <div>
            <p
              className="text-white tracking-widest uppercase"
              style={{ fontFamily: "Georgia, serif", fontSize: "16px" }}
            >
              Lorenzo Ricci
            </p>
            <p className="font-sans text-[10px] tracking-[0.25em] uppercase text-white/30 mt-0.5">
              Admin · Управление на Инвентара
            </p>
          </div>
          <form action={logout}>
            <button
              type="submit"
              className="font-sans text-xs text-white/35 hover:text-white tracking-widest uppercase transition-colors"
            >
              Изход ↗
            </button>
          </form>
        </div>
      </header>

      {/* Admin navigation */}
      <AdminNav />

      {/* Stats strip */}
      <div className="border-b border-white/6 bg-white/2">
        <div className="max-w-5xl mx-auto px-6 py-4 flex items-center gap-8">
          <div>
            <p className="font-sans text-[10px] text-white/30 tracking-wide uppercase">Продукти</p>
            <p className="font-sans text-lg text-white mt-0.5">{totalProducts}</p>
          </div>
          <div className="w-px h-8 bg-white/8" />
          <div>
            <p className="font-sans text-[10px] text-white/30 tracking-wide uppercase">Изчерпани</p>
            <p className={`font-sans text-lg mt-0.5 ${outOfStock > 0 ? "text-red-400" : "text-white/30"}`}>
              {outOfStock}
            </p>
          </div>
          <div className="w-px h-8 bg-white/8" />
          <div>
            <p className="font-sans text-[10px] text-white/30 tracking-wide uppercase">Малко наличност</p>
            <p className={`font-sans text-lg mt-0.5 ${lowStock > 0 ? "text-amber-400" : "text-white/30"}`}>
              {lowStock}
            </p>
          </div>
        </div>
      </div>

      {/* Main content */}
      <main className="max-w-5xl mx-auto px-6 py-10">
        <InventoryTabs active="stock" />
        <InventoryTable rows={rows} costEnabled={costEnabled} canCount={isOwner} />
      </main>
    </div>
  );
}
