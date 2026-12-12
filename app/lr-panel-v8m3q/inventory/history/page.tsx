import Link from "next/link";
import { redirect } from "next/navigation";
import { AdminNav } from "@/components/admin/AdminNav";
import { allProducts } from "@/lib/products";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { getAdminSession } from "@/lib/supabase/admin-db";
import { getMovements } from "@/lib/inventory-server";
import { STOCK_REASON_LABEL } from "@/lib/stock-ledger";
import { whoName } from "@/lib/admin-names";
import { InventoryTabs } from "../InventoryTabs";

export const dynamic = "force-dynamic";

// Инвентар → История (owner 12.12.2026): every stock change, newest first - product, change, stock before → after, reason, order,
// who, when. Only the owner and Павел (role employee); Коко / Деивид never reach /inventory (middleware) and are sent away here too.

const when = (iso: string) =>
  new Date(iso).toLocaleString("bg-BG", { timeZone: "Europe/Sofia", day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });

export default async function InventoryHistoryPage({ searchParams }: { searchParams: Promise<{ slug?: string; reason?: string }> }) {
  const me = await getAdminSession().catch(() => null);
  if (!me || (me.role !== "owner" && me.role !== "employee")) redirect("/lr-panel-v8m3q/orders");
  const { slug = "", reason = "" } = await searchParams;
  const { ready, rows: all } = await getMovements(supabaseAdmin(), { slug: slug || null, limit: 1000 });
  const rows = reason ? all.filter((r) => r.reason === reason) : all;
  const names = new Map(allProducts.map((p) => [p.slug, p.name]));
  const productOptions = [...allProducts].sort((a, b) => a.name.localeCompare(b.name, "bg"));
  const reasons = Object.keys(STOCK_REASON_LABEL);

  return (
    <div className="min-h-screen bg-[#0a0e1f] text-white">
      <AdminNav />
      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
        <InventoryTabs active="history" />
        <form className="flex flex-wrap gap-2 mb-5 items-end" method="get">
          <label className="flex flex-col gap-1 text-[10px] text-white/40 uppercase tracking-wide">Продукт
            <select name="slug" defaultValue={slug} className="bg-white/5 border border-white/15 px-2 py-2 text-sm text-white normal-case tracking-normal">
              <option value="">Всички</option>
              {productOptions.map((p) => <option key={p.slug} value={p.slug}>{p.name}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[10px] text-white/40 uppercase tracking-wide">Причина
            <select name="reason" defaultValue={reason} className="bg-white/5 border border-white/15 px-2 py-2 text-sm text-white normal-case tracking-normal">
              <option value="">Всички</option>
              {reasons.map((r) => <option key={r} value={r}>{STOCK_REASON_LABEL[r]}</option>)}
            </select>
          </label>
          <button className="px-4 py-2 text-[11px] uppercase tracking-[0.15em] bg-white text-[#0a0e1f]">Покажи</button>
          {(slug || reason) && <Link href="/lr-panel-v8m3q/inventory/history" className="px-3 py-2 text-[11px] text-white/50 hover:text-white">изчисти</Link>}
        </form>

        {!ready ? (
          <p className="text-amber-300 text-sm">Историята още не е включена в базата: пусни <code>supabase/inventory_movements.sql</code> в Supabase → SQL Editor.</p>
        ) : !rows.length ? (
          <p className="text-white/40 text-sm">Няма движения{slug || reason ? " за този филтър" : " още"}.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[12px] font-sans border-collapse">
              <thead>
                <tr className="text-left text-white/35 text-[10px] uppercase tracking-wide">
                  <th className="py-2 pr-3">Кога</th><th className="py-2 pr-3">Продукт</th><th className="py-2 pr-3 text-right">Промяна</th>
                  <th className="py-2 pr-3 text-right">Преди → след</th><th className="py-2 pr-3">Причина</th><th className="py-2 pr-3">Поръчка</th>
                  <th className="py-2 pr-3">Кой</th><th className="py-2">Бележка</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t border-white/6 align-top">
                    <td className="py-1.5 pr-3 whitespace-nowrap text-white/55">{when(r.created_at)}</td>
                    <td className="py-1.5 pr-3"><Link href={`/lr-panel-v8m3q/inventory/history?slug=${encodeURIComponent(r.slug)}`} className="hover:underline">{names.get(r.slug) ?? r.slug}</Link></td>
                    <td className={`py-1.5 pr-3 text-right font-mono ${r.delta > 0 ? "text-emerald-400" : r.delta < 0 ? "text-red-300" : "text-white/40"}`}>{r.delta > 0 ? `+${r.delta}` : r.delta}</td>
                    <td className="py-1.5 pr-3 text-right font-mono text-white/60 whitespace-nowrap">{r.stock_before ?? "—"} → {r.stock_after ?? "—"}</td>
                    <td className="py-1.5 pr-3">{STOCK_REASON_LABEL[r.reason] ?? r.reason}</td>
                    <td className="py-1.5 pr-3 font-mono text-white/70">{r.order_ref ?? ""}</td>
                    <td className="py-1.5 pr-3 text-white/70">{whoName(r.actor)}</td>
                    <td className="py-1.5 text-white/45">
                      {r.reason === "count" ? `преброени ${r.counted ?? "?"} − запазени ${r.reserved ?? "?"}` : ""}
                      {r.note ? `${r.reason === "count" ? " · " : ""}${r.note}` : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length >= 1000 && <p className="text-white/30 text-[11px] mt-3">Показани са последните 1000. Избери продукт за по-стари.</p>}
          </div>
        )}
      </main>
    </div>
  );
}
