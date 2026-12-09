// Обаждания за потвърждение (owner 08.12.2026, replaces the 07.12.2026 schedule 30 min / 3 h / 10:00 next day / 3 = Отказана):
//   3 опита общо, ПО ЕДИН НА ДЕН.
//     Ден 0: опит 1 · Ден 1: опит 2 · Ден 2: опит 3 (последен).
//   Работни часове 09:00–19:00, неделя без обаждания (графикът се мести с ден). Поръчка след 19:00 (или в неделя) → ден 0 е
//   следващият работен ден.
// 09.12.2026 (owner, "опрости"): the BOARD no longer uses these colours / sections or the daily limit (lib/no-answer.ts): За обаждане =
// Нови (newest first) + "Не вдига" (oldest call first), every press counts, no "/3". The plan below still feeds the task list / notifications.
//   След 3-тия опит: НЯМА автоматичен отказ - етикет "3/3 опита · реши: Отказва или звънни пак"; отказът е само на ръка.
// Цветът на картата:
//   grey   - звъннато днес („Не вдига“ днес), следващото е утре (или в понеделник)
//   yellow - днес трябва да се звънне („Звънни днес (1/3)“: опитите, които СА направени)
//   red    - пропуснато обаждане („Пропуснато обаждане от вчера (1/3)“)
//   new    - нова поръчка, още без обаждане, денят ѝ е днес (или още не е дошъл)
//   decide - 3/3 опита
// Подредба: червени, жълти, 3/3, нови (най-новите горе), сиви.
// PURE: no database, safe in the browser. The ONE place for the rules.

export const CALL_MAX_ATTEMPTS = 3;
export const WORK_START_H = 9;
export const WORK_END_H = 19;

const TZ = "Europe/Sofia";

function parts(ms: number): { day: string; hour: number; wd: number } {
  const p: Record<string, string> = {};
  for (const x of new Intl.DateTimeFormat("en-GB", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false, weekday: "short" }).formatToParts(new Date(ms))) p[x.type] = x.value;
  const wd = ({ Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 } as Record<string, number>)[p.weekday] ?? 0;
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, wd };
}

/** YYYY-MM-DD in Sofia. */
export const sofiaDayOf = (ms: number): string => parts(ms).day;

const addDays = (day: string, n: number): string => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
const weekdayOf = (day: string): number => { const [y, m, d] = day.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
const isSunday = (day: string) => weekdayOf(day) === 0;

/** The next working day after `day` (Sunday skipped). */
export function nextWorkDay(day: string): string {
  let d = addDays(day, 1);
  while (isSunday(d)) d = addDays(d, 1);
  return d;
}

/** Day 0 of an order: the day it came if that is a working day before 19:00, else the next working day. */
export function firstCallDay(createdMs: number): string {
  const p = parts(createdMs);
  if (p.wd === 0 || p.hour >= WORK_END_H) return nextWorkDay(p.day);
  return p.day;
}

export type CallColor = "red" | "yellow" | "decide" | "new" | "grey";

export type CallPlan = {
  attempts: number;          // "Не вдига" presses so far
  color: CallColor;
  nextAttempt: number | null; // the attempt number due next (1..3), null after 3
  dueDay: string | null;     // YYYY-MM-DD of that attempt
  calledToday: boolean;      // a "Не вдига" today already: the button waits for tomorrow
  label: string;             // "Звънни днес (1/3)", "Звъннато днес (2/3) · последен опит утре" … (attempts made)
  red: boolean;              // color === "red"
  refuse: boolean;           // 3/3: highlight "Отказва"
};

const ddmm = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}`;
const DAY_NAMES = ["неделя", "понеделник", "вторник", "сряда", "четвъртък", "петък", "събота"];
/** "утре" · "в понеделник" · "на 15.12" */
function whenText(day: string, today: string): string {
  if (day === addDays(today, 1)) return "утре";
  if (day <= addDays(today, 6)) return `в ${DAY_NAMES[weekdayOf(day)]}`;
  return `на ${ddmm(day)}`;
}
/** "от вчера" · "от 05.12" */
const sinceText = (day: string, today: string) => (day === addDays(today, -1) ? "от вчера" : `от ${ddmm(day)}`);

/** The last "Не вдига" press: the newest of the stored times and last_attempt_at. */
function lastPress(times: string[], lastAttempt?: string | null): number {
  let best = NaN;
  for (const t of [...times, lastAttempt ?? ""]) { const v = Date.parse(t); if (Number.isFinite(v) && !(v <= best)) best = v; }
  return best;
}

/** Was there a "Не вдига" today (Sofia)? The server refuses a second one (lib/no-answer.ts). */
export function pressedToday(times: string[], lastAttempt: string | null | undefined, now: number): boolean {
  const last = lastPress(times, lastAttempt);
  return Number.isFinite(last) && sofiaDayOf(last) === sofiaDayOf(now);
}

/**
 * The plan of ONE order waiting for confirmation. `times` = the "Не вдига" presses (ISO); `lastAttempt` = orders.last_attempt_at.
 */
/** ONE counter everywhere (owner 08.12.2026): the "Не вдига" presses in the order's history (call_attempt_times), never fewer than
 *  call_attempts (old rows from before the times were kept). The label, the badge, the button and the server all use it. */
export function attemptsOf(callAttempts: number | null | undefined, times: (string | null | undefined)[] | null | undefined): number {
  const t = (times ?? []).filter((x) => x && Number.isFinite(Date.parse(String(x)))).length;
  return Math.max(0, Number(callAttempts ?? 0) | 0, t);
}

export function callPlan(attempts: number, createdAt: string, times: string[], now: number, lastAttempt?: string | null): CallPlan {
  const n = attemptsOf(attempts, times);
  const today = sofiaDayOf(now);
  const last = lastPress(times, lastAttempt);
  const calledToday = n > 0 && Number.isFinite(last) && sofiaDayOf(last) === today;
  const base = { attempts: n, calledToday };

  if (n >= CALL_MAX_ATTEMPTS) {
    return { ...base, color: "decide", nextAttempt: null, dueDay: null, label: `Не вдига (${n}) · реши: Отказва или звънни пак`, red: false, refuse: true };
  }
  const next = n + 1;
  let due: string;
  if (n === 0) {
    const c = Date.parse(createdAt);
    due = Number.isFinite(c) ? firstCallDay(c) : today;
  } else {
    due = Number.isFinite(last) ? nextWorkDay(sofiaDayOf(last)) : today;
  }
  // ONE counter everywhere (owner 08.12.2026): "(n/3)" = the attempts MADE (from the history), the same number as "Не вдига (n/3)".
  // The number of the next attempt is never shown; the last one is called "последен опит".
  const done = `(${n})`;   // owner 09.12.2026: no "/3" anywhere
  const lastOne = next === CALL_MAX_ATTEMPTS;
  if (due < today) return { ...base, color: "red", nextAttempt: next, dueDay: due, label: `Пропуснато обаждане ${sinceText(due, today)} ${done}${lastOne ? " · последен опит" : ""}`, red: true, refuse: false };
  if (n === 0) {
    const label = due === today ? `Нова · звънни днес ${done}` : `Нова · първо обаждане ${whenText(due, today)} ${done}`;
    return { ...base, color: "new", nextAttempt: next, dueDay: due, label, red: false, refuse: false };
  }
  if (due === today) return { ...base, color: "yellow", nextAttempt: next, dueDay: due, label: `Звънни днес ${done}${lastOne ? " · последен опит" : ""}`, red: false, refuse: false };
  const head = calledToday ? "Звъннато днес" : `Звъннато ${Number.isFinite(last) ? ddmm(sofiaDayOf(last)) : ""}`.trim();
  return { ...base, color: "grey", nextAttempt: next, dueDay: due, label: `${head} ${done} · ${lastOne ? "последен опит" : "следващо"} ${whenText(due, today)}`, red: false, refuse: false };
}

/** Is a call due today (the lists of the e-mails / tasks): red, yellow, or a new order whose day is today. */
export const dueTodayAt = (p: CallPlan, now: number): boolean => p.color === "red" || p.color === "yellow" || (p.color === "new" && p.dueDay != null && p.dueDay <= sofiaDayOf(now));

const RANK: Record<CallColor, number> = { red: 0, yellow: 1, decide: 2, new: 3, grey: 4 };

/**
 * The order of "За обаждане": red (the oldest missed first), yellow, 3/3, new (NEWEST on top), grey.
 * `createdMs` breaks ties: newest first everywhere except red / yellow, where the oldest order waits longest.
 */
export function compareCalls(a: { plan: CallPlan; createdMs: number }, b: { plan: CallPlan; createdMs: number }): number {
  const r = RANK[a.plan.color] - RANK[b.plan.color];
  if (r) return r;
  if (a.plan.color === "red" || a.plan.color === "yellow") {
    const d = (a.plan.dueDay ?? "").localeCompare(b.plan.dueDay ?? "");
    if (d) return d;
    return a.createdMs - b.createdMs;
  }
  return b.createdMs - a.createdMs;
}

/** History (owner): every attempt with its day and time, "опит 1: пн 08.12 · 14:20". */
export function attemptLines(times: string[]): string[] {
  const fmt = new Intl.DateTimeFormat("bg-BG", { timeZone: TZ, weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
  const sorted = times.map((t) => Date.parse(t)).filter(Number.isFinite).sort((x, y) => x - y);
  return sorted.map((ms, i) => {
    const p: Record<string, string> = {};
    for (const x of fmt.formatToParts(new Date(ms))) p[x.type] = x.value;
    return `опит ${i + 1}: ${p.weekday} ${p.day}.${p.month} · ${p.hour}:${p.minute}`;
  });
}
