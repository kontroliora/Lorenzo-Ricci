import { redirect } from "next/navigation";
import { AdminNav } from "@/components/admin/AdminNav";
import { ResultsNav } from "@/components/admin/ResultsNav";
import { logout } from "../actions";
import { isOwner } from "@/lib/admin-auth";
import { getRevenue } from "@/lib/revenue";
import { RevenueBoard } from "./RevenueBoard";
import { getProductRevenue } from "@/lib/revenue-products";
import { getSpendPeriods } from "@/lib/roas";
import { getFinanceSummary } from "@/lib/finance";
import { getPeriodRevenue } from "@/lib/revenue-period";
import { PeriodRevenueBlock } from "./PeriodRevenueBlock";

export const dynamic = "force-dynamic";

export default async function RevenuePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // Owner-only. Non-owners are redirected (UX), the RPC returns NULL for them
  // (the real boundary), and the tab is hidden in the nav — defence in depth.
  if (!(await isOwner())) redirect("/lr-panel-v8m3q/orders");

  const sp = await searchParams;
  const [data, products, spend, period] = await Promise.all([getRevenue(), getProductRevenue().catch(() => null), getSpendPeriods().catch(() => null), getPeriodRevenue(sp).catch((e) => { console.error("[revenue] period read error:", e); return null; })]);
  const finance = await getFinanceSummary(spend).catch(() => null);

  return (
    <div className="min-h-screen bg-[#0a0e1f] text-white">
      <header className="border-b border-white/8 px-6 py-4">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <div>
            <p className="text-white tracking-widest uppercase" style={{ fontFamily: "Georgia, serif", fontSize: "16px" }}>Lorenzo Ricci</p>
            <p className="font-sans text-[10px] tracking-[0.25em] uppercase text-white/30 mt-0.5">Admin · Оборот</p>
          </div>
          <form action={logout}>
            <button type="submit" className="font-sans text-xs text-white/35 hover:text-white tracking-widest uppercase transition-colors">Изход ↗</button>
          </form>
        </div>
      </header>

      <AdminNav />
      <ResultsNav />
      {/* Филтър по период (owner, 01.12.2026) — по датата на поръчката; блоковете под него са по датата на доставяне. */}
      {period && <PeriodRevenueBlock data={period} monthOptions={period.months.map((m) => ({ month: m.month, label: m.label }))} />}
      {data
        ? <RevenueBoard data={data} products={products} spend={spend} finance={finance} />
        : <p className="text-white/40 text-sm text-center py-20">Няма достъп или все още няма завършени поръчки.</p>}
    </div>
  );
}
