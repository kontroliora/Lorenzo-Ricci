import { redirect } from "next/navigation";
import { AdminNav } from "@/components/admin/AdminNav";
import { logout } from "../actions";
import { isOwner } from "@/lib/admin-auth";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { readGuardState } from "@/lib/shipment-guard-server";
import { CHECK_TITLE } from "@/lib/shipment-guard";
import { GuardList, type GuardItem } from "./GuardList";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;   // "Провери сега" asks Econt

// "Пазач на пратките" (owner, 02.12.2026): the same list the owner gets on Telegram. Owner only (Коко / Деивид never reach this page:
// the middleware keeps fulfillment on Поръчки, and this check is the second lock).
export default async function PratkiPage() {
  if (!(await isOwner())) redirect("/lr-panel-v8m3q/orders");
  let items: GuardItem[] = [];
  let lastRun: { at: string; detail: string | null } | null = null;
  let error: string | null = null;
  try {
    const r = await readGuardState(supabaseAdmin());
    lastRun = r.lastRun;
    items = [...r.state.entries()].filter(([, s]) => !s.resolved).map(([key, s]) => ({ ...s.problem, key, title: CHECK_TITLE[s.problem.check], firstSeen: new Date(s.firstSeenMs).toISOString(), lastSent: s.lastSentMs ? new Date(s.lastSentMs).toISOString() : null }))
      .sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.check - b.check || a.firstSeen.localeCompare(b.firstSeen));
  } catch (e) { error = e instanceof Error ? e.message : String(e); }
  let runInfo: { error?: string; waybills?: number } = {};
  try { runInfo = JSON.parse(lastRun?.detail ?? "{}"); } catch { /* old row */ }

  return (
    <div className="min-h-screen bg-[#0a0e1f] text-white">
      <header className="border-b border-white/8 px-6 py-4">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <div>
            <p className="text-white tracking-widest uppercase" style={{ fontFamily: "Georgia, serif", fontSize: "16px" }}>Lorenzo Ricci</p>
            <p className="font-sans text-[10px] tracking-[0.25em] uppercase text-white/30 mt-0.5">Admin · Проблеми с пратките</p>
          </div>
          <form action={logout}>
            <button type="submit" className="font-sans text-xs text-white/35 hover:text-white tracking-widest uppercase transition-colors">Изход ↗</button>
          </form>
        </div>
      </header>
      <AdminNav role="owner" />
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8">
        <h1 className="font-sans text-lg font-medium">Пазач на пратките</h1>
        <p className="font-sans text-[13px] text-white/50 mt-1 leading-relaxed">
          Сравнява товарителниците в Еконт (акаунт „lr“, последните 14 дни) с поръчките. Само чете, нищо не поправя.
          Проверява всеки час 08:00-20:00; спешните идват веднага в Telegram, останалите в обобщение в 09:00 и 18:00.
        </p>
        <p className="font-sans text-[12px] text-white/35 mt-2">
          Последна проверка: {lastRun ? new Date(lastRun.at).toLocaleString("bg-BG", { timeZone: "Europe/Sofia", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "още не е минала"}
          {typeof runInfo.waybills === "number" ? ` · ${runInfo.waybills} товарителници` : ""}
        </p>
        {runInfo.error && <p className="font-sans text-[13px] text-red-300 mt-2">Последната проверка не мина: {runInfo.error}. Списъкът е от предишната.</p>}
        {error && <p className="font-sans text-[13px] text-red-300 mt-4">Списъкът не се зареди: {error}</p>}
        <GuardList items={items} />
      </div>
    </div>
  );
}
