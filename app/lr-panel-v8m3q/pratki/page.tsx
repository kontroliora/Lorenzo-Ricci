import { redirect } from "next/navigation";
import { AdminNav } from "@/components/admin/AdminNav";
import { logout } from "../actions";
import { getAdminSession } from "@/lib/supabase/admin-db";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { readGuardState } from "@/lib/shipment-guard-server";
import { CHECK_TITLE, staffSeesProblem } from "@/lib/shipment-guard";
import { GuardList, type GuardItem } from "./GuardList";
import { loadTasks } from "@/lib/staff-tasks-server";
import type { Task } from "@/lib/staff-tasks";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;   // "Провери сега" asks Econt

// "Пазач на пратките" (owner, 02.12.2026): the same list the owner gets on Telegram.
// Коко / Деивид (owner 08.12.2026): the problems of THEIR parcels only (lib/shipment-guard.ts staffSeesProblem), read-only: no
// "Решено" / "Провери сега", no task list of both, no Telegram line, never the "personal Econt profile" suspicion.
export default async function PratkiPage() {
  const session = await getAdminSession().catch(() => null);
  const owner = session?.role === "owner";
  const person = session?.role === "fulfillment" ? (session.shipGroup === "womens_jewelry" ? "Деивид" as const : "Коко" as const) : null;
  if (!owner && !person) redirect("/lr-panel-v8m3q/orders");
  let items: GuardItem[] = [];
  let lastRun: { at: string; detail: string | null } | null = null;
  let error: string | null = null;
  try {
    const r = await readGuardState(supabaseAdmin());
    lastRun = r.lastRun;
    items = [...r.state.entries()].filter(([, s]) => !s.resolved && (owner || (person != null && staffSeesProblem(s.problem, person)))).map(([key, s]) => ({ ...s.problem, key, title: CHECK_TITLE[s.problem.check], firstSeen: new Date(s.firstSeenMs).toISOString(), lastSent: s.lastSentMs ? new Date(s.lastSentMs).toISOString() : null }))
      .sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.check - b.check || a.firstSeen.localeCompare(b.firstSeen));
  } catch (e) { error = e instanceof Error ? e.message : String(e); }
  // "Задачи за Коко и Деивид" (owner, 03.12.2026): every one of their tasks with its status
  let tasks: Task[] = [];
  if (owner) try { tasks = (await loadTasks(supabaseAdmin())).tasks; } catch (e) { error = error ?? (e instanceof Error ? e.message : String(e)); }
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
      <AdminNav role={owner ? "owner" : "fulfillment"} />
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8">
        <h1 className="font-sans text-lg font-medium">{owner ? "Пазач на пратките" : "Проблеми с твоите пратки"}</h1>
        {!owner && <p className="font-sans text-[13px] text-white/50 mt-1 leading-relaxed">Проблемите, които системата вижда при твоите пратки в Еконт. Проверява се всеки час 08:00-20:00. Каквото трябва да направиш, излиза и горе в „Задачи за теб“.</p>}
        {owner && <p className="font-sans text-[13px] text-white/50 mt-1 leading-relaxed">
          Сравнява товарителниците в Еконт (акаунт „lr“, последните 14 дни) с поръчките. Само чете, нищо не поправя.
          Проверява всеки час 08:00-20:00; спешните идват веднага в Telegram, останалите в обобщение в 09:00 и 18:00.
        </p>}
        <p className="font-sans text-[12px] text-white/35 mt-2">
          Последна проверка: {lastRun ? new Date(lastRun.at).toLocaleString("bg-BG", { timeZone: "Europe/Sofia", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "още не е минала"}
          {typeof runInfo.waybills === "number" ? ` · ${runInfo.waybills} товарителници` : ""}
        </p>
        {runInfo.error && <p className="font-sans text-[13px] text-red-300 mt-2">Последната проверка не мина: {runInfo.error}. Списъкът е от предишната.</p>}
        {error && <p className="font-sans text-[13px] text-red-300 mt-4">Списъкът не се зареди: {error}</p>}
        {owner && <section className="mt-6 rounded-xl border border-white/10 bg-white/[0.03] p-4">
          <h2 className="font-sans text-[15px] font-medium">Задачи за Коко и Деивид ({tasks.length})</h2>
          <p className="font-sans text-[12px] text-white/45 mt-1">Излизат им най-горе в панела и по имейл. Неизпълнените отиват в Telegram групата: спешните след 4 работни часа, останалите след 24.</p>
          {tasks.length === 0 ? <p className="font-sans text-[13px] text-white/50 mt-3">Няма задачи.</p> : (
            <ul className="mt-3 space-y-2">
              {tasks.map((t) => (
                <li key={t.key} className="rounded-lg bg-black/20 px-3 py-2 font-sans text-[13px]">
                  <span className={`inline-block mr-2 rounded px-1.5 py-0.5 text-[11px] font-semibold ${t.status === "done" ? "bg-emerald-600/30 text-emerald-200" : t.status === "reopened" ? "bg-amber-500/30 text-amber-100" : "bg-rose-600/40 text-rose-100"}`}>
                    {t.status === "done" ? "направено (чака проверка)" : t.status === "reopened" ? "пак излиза" : "отворена"}
                  </span>
                  <b>{t.person}</b> · {t.ref ?? "—"}{t.customer ? ` · ${t.customer}` : ""}
                  <span className="text-white/40"> · от {new Date(t.firstSeenMs).toLocaleString("bg-BG", { timeZone: "Europe/Sofia", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span>
                  <p className="mt-0.5 text-white/80">{t.urgent ? "🔴 " : ""}{t.text}</p>
                </li>
              ))}
            </ul>
          )}
        </section>}
        <GuardList items={items} readOnly={!owner} />
      </div>
    </div>
  );
}
