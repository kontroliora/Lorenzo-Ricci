// Обаждания за потвърждение (owner 07.12.2026): the schedule of the instruction on top of /lr-panel-v8m3q/orders.
//   0 опита -> звъни веднага (червено след CALL_FIRST_RED_MIN без обаждане)
//   1 опит  -> CALL_SECOND_AFTER_H часа след първия „Не вдига“ (червено, щом времето мине)
//   2 опита -> на следващия ден, по друго време на деня (червено от CALL_THIRD_RED_HOUR:00 на следващия ден)
//   3 опита -> „Отказана“ (червено, докато не се натисне)
// PURE: no database, safe in the browser. The ONE place for the thresholds.

export const CALL_FIRST_RED_MIN = 30;
export const CALL_SECOND_AFTER_H = 3;
export const CALL_THIRD_RED_HOUR = 10;   // Sofia time, the day after the 2nd "Не вдига"
export const CALL_MAX_ATTEMPTS = 3;

const TZ = "Europe/Sofia";

/** Sofia wall-clock date parts of an instant. */
function sofiaYmd(ms: number): { y: number; m: number; d: number } {
  const p: Record<string, string> = {};
  for (const x of new Intl.DateTimeFormat("en-GB", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(ms))) p[x.type] = x.value;
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day) };
}

/** The instant of a Sofia wall-clock time (DST-safe: the offset is read at that very moment). */
export function sofiaWallMs(y: number, m: number, d: number, hour: number, minute = 0): number {
  const guess = Date.UTC(y, m - 1, d, hour, minute);
  const p: Record<string, string> = {};
  for (const x of new Intl.DateTimeFormat("en-GB", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date(guess))) p[x.type] = x.value;
  const shown = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute));
  return guess - (shown - guess);
}

/** CALL_THIRD_RED_HOUR:00 Sofia time on the day after `ms`. */
export function nextDayAt(ms: number, hour = CALL_THIRD_RED_HOUR): number {
  const { y, m, d } = sofiaYmd(ms);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  return sofiaWallMs(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), hour);
}

export type CallPlan = {
  attempts: number;          // "Не вдига" presses so far (0..3+)
  nextAt: number | null;     // when the next call is due (null = no more calls: "Отказана")
  red: boolean;              // late: the row is red and goes on top
  refuse: boolean;           // 3 attempts: highlight "Отказана"
};

/**
 * The plan of ONE order waiting for confirmation. `times` = the "Не вдига" presses (ISO, oldest first); when they are missing the
 * last press (`lastAttempt`) stands in for them.
 */
export function callPlan(attempts: number, createdAt: string, times: string[], now: number, lastAttempt?: string | null): CallPlan {
  const n = Math.max(0, attempts | 0);
  const at = (i: number) => {
    const t = Date.parse(times[i] ?? "");
    return Number.isFinite(t) ? t : Date.parse(lastAttempt ?? "");
  };
  if (n >= CALL_MAX_ATTEMPTS) return { attempts: n, nextAt: null, red: true, refuse: true };
  if (n === 0) {
    const c = Date.parse(createdAt);
    return { attempts: 0, nextAt: c, red: now - c > CALL_FIRST_RED_MIN * 60_000, refuse: false };
  }
  if (n === 1) {
    const t1 = at(0);
    const due = t1 + CALL_SECOND_AFTER_H * 3_600_000;
    return { attempts: 1, nextAt: due, red: Number.isFinite(due) && now >= due, refuse: false };
  }
  const t2 = at(1);
  const due = Number.isFinite(t2) ? nextDayAt(t2) : NaN;
  return { attempts: 2, nextAt: due, red: Number.isFinite(due) && now >= due, refuse: false };
}

const hhmm = (ms: number) => new Date(ms).toLocaleTimeString("bg-BG", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const ddmm = (ms: number) => new Date(ms).toLocaleDateString("bg-BG", { timeZone: TZ, day: "2-digit", month: "2-digit" });

/** 45 мин · 5 ч · 3 дни */
export function lateText(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  if (min < 90) return `${min} мин`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} ч`;
  const d = Math.round(h / 24);
  return `${d} ${d === 1 ? "ден" : "дни"}`;
}

/** "Следващо обаждане: …" for the card. */
export function nextCallText(p: CallPlan, now: number): string {
  if (p.refuse) return "3 опита без отговор → натисни „Отказана“";
  if (p.nextAt == null || !Number.isFinite(p.nextAt)) return "Следващо обаждане: сега";
  if (p.attempts === 0) return p.red ? `Следващо обаждане: веднага · закъснение ${lateText(now - p.nextAt)}` : "Следващо обаждане: веднага";
  const sameDay = sofiaYmd(p.nextAt).d === sofiaYmd(now).d && Math.abs(p.nextAt - now) < 86_400_000;
  const when = sameDay ? hhmm(p.nextAt) : `${ddmm(p.nextAt)} от ${hhmm(p.nextAt)}`;
  const extra = p.attempts === 2 ? " · по друго време на деня от предните обаждания" : "";
  return p.red ? `Следващо обаждане: ${when} – закъснява, звънни сега${extra}` : `Следващо обаждане: ${when}${extra}`;
}

/** The order of the call list: the late ones first (the most late on top), then the rest by their next call. */
export function callSortKey(p: CallPlan): [number, number] {
  return [p.red ? 0 : 1, p.nextAt ?? 0];
}
