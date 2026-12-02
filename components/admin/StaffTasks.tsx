"use client";
// "Задачи за теб (N)" (owner, 03.12.2026): the red block on top of every panel tab for Коко / Деивид - what the shipment guard found
// that THEY can fix, one plain sentence each, "📞 Звънни" and "Направено". "Направено" hides it; the guard's next run checks it and,
// if it is not really fixed, it comes back marked "Още не е оправено". Refreshes on every tab change and every 2 minutes.
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { doneTask, getMyTasks, type MyTask } from "@/app/lr-panel-v8m3q/staff-task-actions";
import { toE164 } from "@/app/lr-panel-v8m3q/orders/CallUi";

const when = (ms: number) => new Date(ms).toLocaleString("bg-BG", { timeZone: "Europe/Sofia", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export function StaffTasks() {
  const pathname = usePathname() ?? "";
  const router = useRouter();
  const [tasks, setTasks] = useState<MyTask[] | null>(null);
  const [gone, setGone] = useState<Set<string>>(new Set());
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();

  useEffect(() => {
    if (pathname.endsWith("/login")) return;
    let alive = true;
    const load = () => getMyTasks().then((r) => { if (alive) { setTasks(r); setGone(new Set()); } }).catch(() => {});
    load();
    const t = setInterval(load, 120_000);
    return () => { alive = false; clearInterval(t); };
  }, [pathname]);

  const list = (tasks ?? []).filter((t) => !gone.has(t.key));
  if (!tasks || !list.length || pathname.endsWith("/login")) return null;

  return (
    <div data-staff-tasks className="bg-rose-700 text-white border-b border-rose-400/50">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-3 font-sans">
        <p className="text-[16px] font-bold">Задачи за теб ({list.length})</p>
        {err && <p className="mt-1 text-[13px] bg-black/25 rounded px-2 py-1">{err}</p>}
        <ul className="mt-2 space-y-2">
          {list.map((t) => {
            const tel = toE164(t.phone);
            return (
              <li key={t.key} className="rounded-lg bg-black/25 px-3 py-2.5">
                <p className="text-[13px] opacity-90">
                  <b>{t.ref}</b>{t.customer ? ` · ${t.customer}` : ""}{tel.display ? ` · ${tel.display}` : ""}
                  <span className="opacity-70"> · от {when(t.since)}</span>
                </p>
                {t.reopened && <p className="mt-1 text-[13px] font-bold text-amber-200">Още не е оправено.</p>}
                <p className="mt-1 text-[15px] font-semibold leading-snug">{t.urgent ? "🔴 " : ""}{t.text}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {tel.href && (
                    <a href={`tel:${tel.href}`} className="inline-flex items-center gap-1.5 h-10 px-4 rounded-lg bg-emerald-600 text-white text-[14px] font-bold no-underline">📞 Звънни</a>
                  )}
                  {t.ref && (
                    <a href={`/lr-panel-v8m3q/orders?order=${encodeURIComponent(t.ref)}`} className="inline-flex items-center h-10 px-4 rounded-lg bg-white/15 text-white text-[14px] font-semibold no-underline">Отвори поръчката</a>
                  )}
                  <button type="button" disabled={busy}
                    onClick={() => start(async () => {
                      setErr(null);
                      const e = await doneTask(t.key);
                      if (e) setErr(e); else { setGone((g) => new Set(g).add(t.key)); router.refresh(); }
                    })}
                    className="h-10 px-4 rounded-lg bg-white text-rose-800 text-[14px] font-bold disabled:opacity-60">
                    ✓ Направено
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
