// "Непотърсени" calls (owner 08.12.2026): a parcel waiting at the customer's Econt office. PURE (browser + server + tests).
//   Day 3 at the office -> call 1/2. Day 5 -> call 2/2 (urgent, red). Day 7 -> "Последен шанс: връща се утре" (only when the customer
//   has no promise for a day that is still ahead; a promise that passed without the parcel being taken brings it back).
//   "Ще я вземе на <дата>": the next call moves to the day after that date. "Не вдига" / "Друго": the call counts, next by the schedule.
//   "Отказва": no more calls; the owner decides. Once Econt reports the parcel taken, it is no longer "waiting" and all of this is gone.
// Days are Sofia calendar days; day 1 = the day the parcel arrived at the office.

export const PICKUP_CALL_DAYS = [3, 5] as const;   // call 1/2, call 2/2
export const PICKUP_URGENT_DAY = 5;
export const PICKUP_LAST_CHANCE_DAY = 7;

export type PickupOutcome = "will_take" | "no_answer" | "refuses" | "other";
export type PickupCallEntry = { at: string; by: string; outcome: PickupOutcome; takeDay?: string | null; note?: string | null };
export type PickupLog = { calls: PickupCallEntry[] };

export const OUTCOME_TEXT: Record<PickupOutcome, string> = { will_take: "Ще я вземе", no_answer: "Не вдига", refuses: "Отказва", other: "Друго" };

const TZ = "Europe/Sofia";
/** YYYY-MM-DD in Sofia. */
export function sofiaDay(ms: number): string {
  const p: Record<string, string> = {};
  for (const x of new Intl.DateTimeFormat("en-GB", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(ms))) p[x.type] = x.value;
  return `${p.year}-${p.month}-${p.day}`;
}
/** day + n calendar days (YYYY-MM-DD). */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}
const ddmm = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}`;

export type PickupPlan = {
  day: number;              // day at the office (1 = arrival day)
  urgent: boolean;          // day 5+
  made: number;             // calls recorded (all outcomes)
  counted: number;          // shown as N/2 (max 2)
  refused: boolean;
  promiseDay: string | null;   // an active "ще я вземе на" (today or later)
  nextDay: string | null;   // YYYY-MM-DD of the next call (null = no more calls)
  dueToday: boolean;        // the next call is today or overdue
  lastChance: boolean;      // the due call is the day-7 "връща се утре" one
  label: string;            // "Обаждане 0/2 · днес", "1/2 · следващо на 08.12", "2/2 · направено", "Последен шанс: връща се утре"
};

/**
 * The call plan of ONE waiting parcel. `arrivedMs` = when it arrived at the office (PickupInfo.since); `log` = the recorded calls.
 */
export function pickupPlan(arrivedMs: number, log: PickupLog | null | undefined, now: number): PickupPlan {
  const today = sofiaDay(now);
  const arrival = sofiaDay(arrivedMs);
  const dayOf = (n: number) => addDays(arrival, n - 1);
  const day = Math.round((Date.parse(today) - Date.parse(arrival)) / 86_400_000) + 1;
  const calls = [...(log?.calls ?? [])].sort((a, b) => a.at.localeCompare(b.at));
  const made = calls.length;
  const counted = Math.min(made, PICKUP_CALL_DAYS.length);
  const urgent = day >= PICKUP_URGENT_DAY;
  const refused = calls.some((c) => c.outcome === "refuses");
  const last = calls[made - 1];
  const promise = last?.outcome === "will_take" && last.takeDay ? last.takeDay : null;
  const promiseDay = promise && promise >= today ? promise : null;
  const base = { day, urgent, made, counted, refused, promiseDay };
  if (refused) return { ...base, nextDay: null, dueToday: false, lastChance: false, label: "Клиентът отказва" };

  // the next call by the schedule: 1/2 on day 3, 2/2 on day 5, then the last chance on day 7 (once)
  let next: string | null;
  let lastChance = false;
  if (made < PICKUP_CALL_DAYS.length) next = dayOf(PICKUP_CALL_DAYS[made]);
  else {
    const lastChanceDay = dayOf(PICKUP_LAST_CHANCE_DAY);
    const calledOnOrAfter = (d: string) => calls.some((c) => sofiaDay(Date.parse(c.at)) >= d);
    next = calledOnOrAfter(lastChanceDay) ? null : lastChanceDay;
    lastChance = next != null;
  }
  // a promise moves the next call to the day after the promised day
  if (promise) {
    const after = addDays(promise, 1);
    if (next == null) {
      // all calls made: a broken promise still brings the last chance back (once, on the day after the promise)
      next = calls.some((c) => sofiaDay(Date.parse(c.at)) >= after) ? null : after;
      lastChance = next != null;
    } else next = after > next ? after : next;
  }
  const dueToday = next != null && next <= today;
  const label = lastChance && dueToday ? "Последен шанс: връща се утре"
    : next == null ? `${counted}/2 · направено`
    : dueToday ? `Обаждане ${counted}/2 · днес`
    : promiseDay ? `${counted}/2 · обеща ${promiseDay === today ? "днес" : ddmm(promiseDay)} · следващо на ${ddmm(next)}`
    : `${counted}/2 · следващо на ${ddmm(next)}`;
  return { ...base, nextDay: next, dueToday, lastChance, label };
}

/** "Звъннах (1/2) · Деивид · 14:20 · Ще я вземе утре" - the history line. */
export function callHistoryText(made: number, person: string, at: number, e: Pick<PickupCallEntry, "outcome" | "takeDay" | "note">, today = sofiaDay(at)): string {
  const hm = new Date(at).toLocaleTimeString("bg-BG", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
  const when = e.takeDay ? (e.takeDay === today ? " днес" : e.takeDay === addDays(today, 1) ? " утре" : ` на ${ddmm(e.takeDay)}`) : "";
  const what = e.outcome === "will_take" ? `Ще я вземе${when}` : e.outcome === "other" ? `Друго${e.note ? `: ${e.note}` : ""}` : OUTCOME_TEXT[e.outcome];
  const n = Math.min(made, 2);
  return `Звъннах (${made > 2 ? "последен шанс" : `${n}/2`}) · ${person} · ${hm} · ${what}`;
}
