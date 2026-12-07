"use client";
import { useState, useTransition } from "react";
import { checkNow, resolveProblem } from "./actions";

export type GuardItem = {
  key: string; check: number; urgent: boolean; title: string; text: string; who: string;
  ref: string | null; customer: string | null; awb: string | null; firstSeen: string; lastSent: string | null;
};

const when = (iso: string) => new Date(iso).toLocaleString("bg-BG", { timeZone: "Europe/Sofia", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export function GuardList({ items, readOnly = false }: { items: GuardItem[]; readOnly?: boolean }) {   // readOnly: Коко / Деивид
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const list = items.filter((i) => !hidden.has(i.key));
  const urgent = list.filter((i) => i.urgent).length;

  return (
    <div className="mt-6">
      <div className="flex flex-wrap items-center gap-3">
        <p className="font-sans text-sm">
          {list.length ? <><b>{list.length}</b> {list.length === 1 ? "проблем" : "проблема"}{urgent ? <span className="text-red-300"> · {urgent} спешни</span> : null}</> : "Няма проблеми."}
        </p>
        {!readOnly && <button type="button" disabled={busy}
          onClick={() => start(async () => { setMsg(null); const r = await checkNow(); setMsg(r.ok ? "Проверено." : `Грешка: ${r.error ?? "?"}`); })}
          className="ml-auto font-sans text-[12px] tracking-[0.12em] uppercase border border-white/20 rounded px-3 py-2 hover:bg-white/5 disabled:opacity-50">
          {busy ? "Проверявам…" : "Провери сега"}
        </button>}
      </div>
      {msg && <p className="font-sans text-[12px] text-white/50 mt-2">{msg} Проверката от тук не праща Telegram.</p>}
      <ul className="mt-4 space-y-3">
        {list.map((i) => (
          <li key={i.key} className={`rounded-lg border px-4 py-3 ${i.urgent ? "border-red-400/40 bg-red-500/[0.06]" : "border-white/10 bg-white/[0.02]"}`}>
            <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
              <p className="font-sans text-[13px] font-medium">
                {i.urgent ? "🔴 " : "🟡 "}{i.ref ? <a className="underline" href={`/lr-panel-v8m3q/orders?order=${encodeURIComponent(i.ref)}`}>{i.ref}</a> : "без поръчка"}
                {i.customer ? <span className="text-white/60"> · {i.customer}</span> : null}
              </p>
              {!readOnly && <button type="button" disabled={busy}
                onClick={() => start(async () => { const r = await resolveProblem(i.key); if (r.ok) setHidden((h) => new Set(h).add(i.key)); else setMsg("Не се записа. Опитай пак."); })}
                className="ml-auto font-sans text-[11px] tracking-[0.12em] uppercase border border-white/20 rounded px-3 py-1.5 hover:bg-white/5 disabled:opacity-50">
                Решено
              </button>}
            </div>
            <p className="font-sans text-[13px] mt-1"><span className="text-white/60">{i.title}:</span> {i.text}</p>
            <p className="font-sans text-[12px] text-white/40 mt-1">Отговаря: <b className="text-white/70">{i.who}</b> · открит {when(i.firstSeen)}{i.lastSent && !readOnly ? ` · пратен в Telegram ${when(i.lastSent)}` : ""}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
