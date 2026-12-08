"use client";
// "Задачи за теб (N)" (owner, 03.12.2026; compact 05.12.2026): what the shipment guard found that Коко / Деивид can fix. It sits
// UNDER the menu (components/admin/AdminNav.tsx), collapsed to one thin red bar with the most urgent task; a tap opens it (the
// choice is remembered on this device). Open: one compact row per task (поръчка · клиент · what to do · 📞 · ✓), the same kind of
// task grouped ("Непотърсени пратки (5)"), urgent ones first in red, the rest orange, at most 5 visible + "Покажи всички".
// "✓" = Направено: it hides the task; the guard's next run checks it and, if it is not really fixed, it comes back as
// "Още не е оправено". The owner sees everyone's tasks with the person's name. Refreshes on every tab change and every 2 minutes.
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { doneTask, getMyTasks, type MyTask } from "@/app/lr-panel-v8m3q/staff-task-actions";
import { toE164 } from "@/app/lr-panel-v8m3q/orders/CallUi";

const OPEN_KEY = "lr-staff-tasks-open";
const VISIBLE = 5;

/** Groups by the guard check (the key's prefix): the title says what to do for all of them. */
const GROUP_TITLE: Record<string, (n: number) => string> = {
  "12!": (n) => `Връщат се до 1 ден (${n}): звънни ДНЕС да ги вземат`,
  "12": (n) => `Непотърсени пратки (${n}): звънни да ги вземат`,
  "7": (n) => `Пратки, неприети от Еконт (${n}): занеси ги в Еконт`,
  "8": (n) => `Товарителници с проблем (${n})`,
  "1": (n) => `Наложен платеж за проверка (${n})`,
  "5": (n) => `Две пратки към един клиент (${n}): звънни`,
  call: (n) => `Обаждания за потвърждение днес (${n})`,
};
/** Непотърсени that go back within a day (owner 05.12.2026): their own group, always first. */
const critical = (t: MyTask) => t.returnsInDays != null && t.returnsInDays <= 1;
const groupOf = (t: MyTask) => (critical(t) ? "12!" : t.key.split(":")[0]);

type Item = { kind: "one"; t: MyTask } | { kind: "group"; check: string; title: string; list: MyTask[]; urgent: boolean };

function itemsOf(list: MyTask[]): Item[] {
  const by = new Map<string, MyTask[]>();
  for (const t of list) by.set(groupOf(t), [...(by.get(groupOf(t)) ?? []), t]);
  const out: Item[] = [];
  const seen = new Set<string>();
  for (const t of list) {                       // keeps the server's order (reopened, urgent, oldest first)
    const c = groupOf(t);
    const same = by.get(c) ?? [];
    if (same.length < 2 && c !== "12!") { out.push({ kind: "one", t }); continue; }
    if (seen.has(c)) continue;
    seen.add(c);
    if (c === "12!") same.sort((a, b) => (a.returnsInDays ?? 9) - (b.returnsInDays ?? 9));
    const title = GROUP_TITLE[c]?.(same.length) ?? `Задачи от един вид (${same.length})`;
    out.push({ kind: "group", check: c, title, list: same, urgent: c === "12!" || same.some((x) => x.urgent || x.reopened) });
  }
  // returning within a day first, then urgent (red), then the rest - stable inside each
  const first = out.filter((i) => i.kind === "group" && i.check === "12!");
  const rest = out.filter((i) => !(i.kind === "group" && i.check === "12!"));
  return [...first, ...rest.filter(urgentItem), ...rest.filter((i) => !urgentItem(i))];
}
const urgentItem = (i: Item) => (i.kind === "one" ? i.t.urgent || i.t.reopened : i.urgent);

/** The short line of Коко / Деивид (owner 08.12.2026): replaces the red bar on their board. "днес спешно" = the calls due today, the
 *  parcels going back within a day, other urgent tasks and the duplicates to check; "Вчера пропусна" = the missed (red) calls. */
export type StaffLine = { name: string; dupCount: number; pickupUrgent: number; onOpenTab?: (view: string) => void };
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function StaffTasks({ line }: { line?: StaffLine } = {}) {
  const pathname = usePathname() ?? "";
  const router = useRouter();
  const [tasks, setTasks] = useState<MyTask[] | null>(null);
  const [gone, setGone] = useState<Set<string>>(new Set());
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());

  useEffect(() => {
    try { setOpen(localStorage.getItem(OPEN_KEY) === "1"); } catch { /* private mode: stays closed */ }
  }, []);
  useEffect(() => {
    if (pathname.endsWith("/login")) return;
    let alive = true;
    const load = () => getMyTasks().then((r) => { if (alive) { setTasks(r); setGone(new Set()); } }).catch(() => {});
    load();
    const t = setInterval(load, 120_000);
    return () => { alive = false; clearInterval(t); };
  }, [pathname]);

  const list = (tasks ?? []).filter((t) => !gone.has(t.key));
  if (pathname.endsWith("/login")) return null;
  if (!line && (!tasks || !list.length)) return null;

  const owner = list.some((t) => t.person);
  const toggle = () => setOpen((o) => { const n = !o; try { localStorage.setItem(OPEN_KEY, n ? "1" : "0"); } catch { /* ignore */ } return n; });
  const items = itemsOf(list);
  const shown = all ? items : items.slice(0, VISIBLE);
  const top = items[0];
  const topText = !top ? "" : top.kind === "one" ? `${top.t.ref ?? ""} · ${top.t.text}` : top.title;
  const done = (key: string) => start(async () => {
    setErr(null);
    const e = await doneTask(key);
    if (e) setErr(e); else { setGone((g) => new Set(g).add(key)); router.refresh(); }
  });

  const row = (t: MyTask, inGroup = false) => {  // in a group the sentence stays: office and days differ per parcel
    const tel = toE164(t.phone);
    const red = t.urgent || t.reopened;
    return (
      <li key={t.key} className={`flex items-center gap-2 py-1.5 pl-2 pr-1 border-l-2 ${red ? "border-rose-500" : "border-amber-500/70"} ${inGroup ? "ml-3" : ""}`}>
        <div className="min-w-0 flex-1 text-[13px] leading-snug">
          {t.ref ? <a href={`/lr-panel-v8m3q/orders?order=${encodeURIComponent(t.ref)}`} className="font-bold text-white underline-offset-2 hover:underline">{t.ref}</a> : null}
          {t.customer ? <span className="text-white/60"> · {t.customer}</span> : null}
          {t.person ? <span className="text-white/45"> · {t.person}</span> : null}
          <span className={red ? " text-rose-300" : " text-amber-200/90"}> · {t.reopened ? "Още не е оправено. " : ""}{t.text}</span>
        </div>
        {tel.href && (
          <a href={`tel:${tel.href}`} aria-label={`Звънни на ${t.customer ?? ""}`} className="shrink-0 w-8 h-8 grid place-items-center rounded-md bg-emerald-600/90 text-[14px] no-underline">📞</a>
        )}
        {!t.call && <button type="button" disabled={busy} onClick={() => done(t.key)} aria-label="Направено" title="Направено"
          className="shrink-0 w-8 h-8 grid place-items-center rounded-md bg-white/10 text-white text-[15px] font-bold hover:bg-white/20 disabled:opacity-50">✓</button>}
      </li>
    );
  };

  const listBody = open && list.length > 0 && (
    <div className="bg-[#1a0d14]">
      <div className="max-w-5xl mx-auto px-3 sm:px-6 py-2">
        {err && <p className="mb-1 text-[12px] text-rose-200 bg-black/30 rounded px-2 py-1">{err}</p>}
        <ul className="space-y-1">
          {shown.map((it) => {
            if (it.kind === "one") return row(it.t);
            const expanded = it.check === "12!" ? !openGroups.has(it.check) : openGroups.has(it.check);   // "12!" open by default
            return (
              <li key={`g:${it.check}`}>
                <button type="button" onClick={() => setOpenGroups((g) => { const n = new Set(g); if (n.has(it.check)) n.delete(it.check); else n.add(it.check); return n; })}
                  className={`w-full text-left py-1.5 pl-2 border-l-2 text-[13px] font-semibold ${it.urgent ? "border-rose-500 text-rose-300" : "border-amber-500/70 text-amber-200/90"}`}>
                  {it.title} <span className="text-white/50">{expanded ? "▴" : "▾"}</span>
                </button>
                {expanded && <ul className="space-y-1">{it.list.map((t) => row(t, true))}</ul>}
              </li>
            );
          })}
        </ul>
        {items.length > VISIBLE && (
          <button type="button" onClick={() => setAll((a) => !a)} className="mt-1 text-[12.5px] text-white/60 underline underline-offset-2">
            {all ? "Покажи по-малко" : `Покажи всички (${items.length})`}
          </button>
        )}
      </div>
    </div>
  );

  if (line) {
    const calls = list.filter((t) => t.call);
    const missed = calls.filter((t) => t.urgent).length;
    // Непотърсени: the board's "спешни" (day 5+, the same number as on the tab) - the guard's "returns within a day" are among them
    const back = line.pickupUrgent;
    const other = list.filter((t) => !t.call && !critical(t) && (t.urgent || t.reopened)).length;
    const parts: { text: string; tab?: string }[] = [];
    if (calls.length) parts.push({ text: plural(calls.length, "обаждане", "обаждания"), tab: "new" });
    if (back) parts.push({ text: `${plural(back, "непотърсена пратка", "непотърсени пратки")} (5+ дни)`, tab: "pickup" });
    if (line.dupCount) parts.push({ text: `${plural(line.dupCount, "дубликат", "дубликата")} за проверка`, tab: "new" });
    if (other) parts.push({ text: plural(other, "задача", "задачи") });
    const hot = parts.length > 0;
    const loading = tasks === null;   // never "нищо спешно" before the calls / tasks are read
    return (
      <div data-staff-line className="font-sans rounded-xl overflow-hidden" style={{ border: `1px solid ${hot ? "rgba(240,149,149,0.55)" : "rgba(151,196,89,0.45)"}`, background: hot ? "rgba(163,45,45,0.12)" : "rgba(151,196,89,0.07)" }}>
        <button type="button" onClick={toggle} aria-expanded={open} className="w-full text-left px-3.5 py-2.5">
          <div className="text-[14px] leading-snug">
            <b className={hot ? "text-rose-200" : "text-lime-200"}>{line.name}, днес {hot ? "спешно:" : loading ? "…" : "няма нищо спешно ✓"}</b>{" "}
            {loading && <span className="text-white/45">{parts.length ? " · " : ""}зареждам задачите…</span>}
            {parts.map((p, i) => (
              <span key={i}>
                {i > 0 && <span className="text-white/35"> · </span>}
                {p.tab && line.onOpenTab
                  ? <span role="link" tabIndex={0} onClick={(e) => { e.stopPropagation(); line.onOpenTab?.(p.tab!); }} className="text-white underline underline-offset-2 decoration-white/30">{p.text}</span>
                  : <span className="text-white">{p.text}</span>}
              </span>
            ))}
          </div>
          {missed > 0 && <div className="text-[13px] mt-0.5 text-amber-200">Вчера пропусна: <b>{plural(missed, "обаждане", "обаждания")}</b> <span className="text-white/45">(червените в „За обаждане“)</span></div>}
          {list.length > 0 && <div className="text-[11.5px] mt-1 text-white/45">{open ? "▴ скрий списъка" : `▾ целият списък (${list.length})`}</div>}
        </button>
        {listBody}
      </div>
    );
  }

  return (
    <div data-staff-tasks className="font-sans border-b border-rose-900/60">
      <button type="button" onClick={toggle} aria-expanded={open}
        className="w-full bg-rose-700 text-white">
        <div className="max-w-5xl mx-auto px-3 sm:px-6 h-9 flex items-center gap-2 text-left">
          <span className="shrink-0 text-[13px] font-bold">{owner ? "Задачи за Коко и Деивид" : "Задачи за теб"} ({list.length}) {open ? "▴" : "▾"}</span>
          {!open && <span className="min-w-0 flex-1 truncate text-[12.5px] text-white/85">· {topText}</span>}
        </div>
      </button>
      {listBody}
    </div>
  );
}
