// "Задачи за теб" (owner, 03.12.2026): the shipment guard's problems that Коко or Деивид can fix themselves (lib/shipment-guard.ts
// Problem.task) reach them - in the panel, by e-mail - and, when they are left undone, the owner's Telegram group. PURE: no I/O, so
// the hour and escalation rules are tested (scripts/test-staff-tasks.mjs); lib/staff-tasks-server.ts does the reading and sending.
//
// Active hours (only these count, and nothing is sent outside them):
//   Коко   09:00-19:00 Mon-Fri, Sat 09:00-13:00, never on Sunday
//   Деивид 08:00-24:00 every day
// E-mail: Коко one at 08:30 Mon-Sat when he has open tasks. Деивид (owner, 03.12.2026): at 08:00 every open task (only if any);
//   during the day a separate e-mail ONLY for an urgent task, once per task; no other reminders. His 15:00 "Преди Еконт" list
//   (what has to leave today) is built from the "За пращане днес" screen in lib/staff-tasks-server.ts.
// Escalation to the Telegram group: urgent after 4 active hours without "Направено", the rest after 24; also at once when
//   "Направено" was pressed but the guard still finds the problem. Once a day per task, while it stays open.
import type { StaffPerson, StaffTask } from "./shipment-guard";
import type { ShipRow } from "./ship-today";

export type { StaffPerson };
const H = 3_600_000;
export const ESCALATE_URGENT_MS = 4 * H;
export const ESCALATE_NORMAL_MS = 24 * H;
/** "Направено" is believed for this long: the guard must have run at least this long after the press before it says "not fixed". */
export const DONE_GRACE_MS = 60 * 60_000;

// ── Sofia calendar ───────────────────────────────────────────────────────────
const FMT = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Sofia", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23" });
const WD: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
export function sofia(at: number): { y: number; m: number; d: number; h: number; min: number; dow: number; day: string } {
  const p = Object.fromEntries(FMT.formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  const y = Number(p.year), m = Number(p.month), d = Number(p.day);
  return { y, m, d, h: Number(p.hour), min: Number(p.minute), dow: WD[p.weekday] ?? 0, day: `${p.year}-${p.month}-${p.day}` };
}
/** The UTC instant of a Sofia wall-clock time on a Sofia date (DST-safe: the offset is read at that very hour). */
function sofiaToUtc(y: number, m: number, d: number, h: number): number {
  const guess = Date.UTC(y, m - 1, d, h);
  const s = sofia(guess);
  const asUtc = Date.UTC(s.y, s.m - 1, s.d, s.h, s.min);
  return guess - (asUtc - guess);
}

/** The active window(s) of a person on the Sofia day of `at` (start/end in ms), [] on a day off. */
export function windowOf(person: StaffPerson, at: number): { start: number; end: number } | null {
  const s = sofia(at);
  if (person === "Деивид") return { start: sofiaToUtc(s.y, s.m, s.d, 8), end: sofiaToUtc(s.y, s.m, s.d, 8) + 16 * H };
  if (s.dow === 0) return null;
  const endH = s.dow === 6 ? 13 : 19;
  return { start: sofiaToUtc(s.y, s.m, s.d, 9), end: sofiaToUtc(s.y, s.m, s.d, endH) };
}
export function isActive(person: StaffPerson, at: number): boolean {
  const w = windowOf(person, at);
  return !!w && at >= w.start && at < w.end;
}
/** Active milliseconds between two instants (only the person's working hours count). */
export function activeMs(person: StaffPerson, from: number, to: number): number {
  if (!(to > from)) return 0;
  let total = 0;
  // walk the Sofia days by their noon (noon + 24 h always lands on the next Sofia day, even on a 23 / 25 h DST day)
  let cur = from;
  for (let i = 0; i < 400; i++) {
    const s = sofia(cur);
    const noon = sofiaToUtc(s.y, s.m, s.d, 12);
    if (noon - 12 * H > to) break;
    const w = windowOf(person, noon);
    if (w) total += Math.max(0, Math.min(to, w.end) - Math.max(from, w.start));
    cur = noon + 24 * H;
  }
  return total;
}

// ── Task state ───────────────────────────────────────────────────────────────
export type TaskStatus = "open" | "done" | "reopened";
/** Stored per guard problem key (health_status "_st:<key>"). */
export type TaskState = {
  createdMs: number;              // first time the task was shown to the person (the clock starts here)
  doneAtMs?: number | null;       // "Направено" pressed (hidden until the guard checks)
  doneBy?: string | null;
  reopenedAtMs?: number | null;   // the guard still found it after "Направено"
  reopenCount?: number;
  lastMailedMs?: number | null;
  escalatedDay?: string | null;   // Sofia day of the last Telegram escalation
};
export type Task = StaffTask & {
  key: string; orderId: number | null; ref: string | null; customer: string | null; phone: string | null;
  firstSeenMs: number;            // when the guard first saw the problem ("от кога стои")
  status: TaskStatus; state: TaskState;
};
export type GuardEntry = { key: string; firstSeenMs: number; resolved: boolean; problem: { orderId: number | null; ref: string | null; customer: string | null; task?: StaffTask } };

/**
 * The tasks now. `guardRunMs` = the last time the guard looked at Econt; a task marked "Направено" before that run (with the grace)
 * that is still in the guard's list comes back as "reopened". Tasks whose problem is gone (or the owner marked "Решено") disappear.
 */
export function buildTasks(entries: GuardEntry[], prev: Map<string, TaskState>, guardRunMs: number, now: number, phones: Map<number, string | null> = new Map()): { tasks: Task[]; state: Map<string, TaskState> } {
  const state = new Map<string, TaskState>();
  const tasks: Task[] = [];
  for (const e of entries) {
    const t = e.problem.task;
    if (!t || e.resolved) continue;
    const s: TaskState = { ...(prev.get(e.key) ?? { createdMs: now }) };
    let status: TaskStatus = s.reopenedAtMs ? "reopened" : "open";
    if (s.doneAtMs && t.once) status = "done";   // a call: "Направено" = called, it does not come back
    else if (s.doneAtMs) {
      if (guardRunMs >= s.doneAtMs + DONE_GRACE_MS) {
        s.reopenedAtMs = guardRunMs; s.reopenCount = (s.reopenCount ?? 0) + 1; s.doneAtMs = null; s.escalatedDay = null; status = "reopened";
      } else status = "done";
    }
    state.set(e.key, s);
    tasks.push({ ...t, key: e.key, orderId: e.problem.orderId, ref: e.problem.ref, customer: e.problem.customer,
      phone: e.problem.orderId != null ? phones.get(e.problem.orderId) ?? null : null, firstSeenMs: e.firstSeenMs, status, state: s });
  }
  tasks.sort((a, b) => Number(b.status === "reopened") - Number(a.status === "reopened") || Number(b.urgent) - Number(a.urgent) || a.firstSeenMs - b.firstSeenMs);
  return { tasks, state };
}

export const isOpen = (t: Task) => t.status !== "done";

/** Escalate this task to the owner's Telegram group now? (open/reopened, the person is at work, once per Sofia day) */
export function escalationDue(t: Task, now: number): boolean {
  if (!isOpen(t) || !isActive(t.person, now)) return false;
  if (t.state.escalatedDay === sofia(now).day) return false;
  if (t.status === "reopened") return true;
  return activeMs(t.person, t.state.createdMs, now) >= (t.urgent ? ESCALATE_URGENT_MS : ESCALATE_NORMAL_MS);
}

/** Which of this person's open tasks go into an e-mail now ([] = no e-mail). `mailedDay` = Sofia day of his last e-mail. */
export function mailDue(person: StaffPerson, tasks: Task[], now: number, mailedDay: string | null): Task[] {
  const mine = tasks.filter((t) => t.person === person && isOpen(t));
  if (!mine.length) return [];
  const s = sofia(now);
  if (person === "Коко") {
    // one a day at 08:30, Mon-Sat
    if (s.dow === 0 || mailedDay === s.day) return [];
    const mins = s.h * 60 + s.min;
    return mins >= 8 * 60 + 30 && mins < (s.dow === 6 ? 13 : 19) * 60 ? mine : [];
  }
  return deividMail(mine, now, mailedDay).list;
}

/** Деивид's e-mail now: "morning" = the 08:00 one with every open task (08:00-08:59, once a day); "urgent" = an urgent task that
 *  was never e-mailed (once per task); otherwise none. The tasks given are his open ones. */
export function deividMail(mine: Task[], now: number, mailedDay: string | null): { kind: "morning" | "urgent" | null; list: Task[] } {
  if (!mine.length || !isActive("Деивид", now)) return { kind: null, list: [] };
  const s = sofia(now);
  if (s.h === 8 && mailedDay !== s.day) return { kind: "morning", list: mine };
  const urgent = mine.filter((t) => t.urgent && t.state.lastMailedMs == null);
  return urgent.length ? { kind: "urgent", list: urgent } : { kind: null, list: [] };
}

/** "3 ч" / "2 д" - how long it has been waiting (wall clock, for people). */
export function ageText(fromMs: number, now: number): string {
  const h = Math.max(0, Math.floor((now - fromMs) / H));
  return h < 48 ? `${h} ч` : `${Math.floor(h / 24)} дни`;
}

// 15:00 "Преди Еконт" (Деивид): his parcels still on "За пращане днес" + his waybills Econt has not taken (guard check 7).
export type BeforeEcontLine = { ref: string; name: string; what: string; phone: string | null };
export function beforeEcontLines(rows: ShipRow[], tasks: Task[]): BeforeEcontLine[] {
  const out: BeforeEcontLine[] = rows.map((r) => ({
    ref: r.ref, name: r.name, phone: r.phone,
    what: r.state === "error" ? `Товарителницата не стана: ${r.error ?? "провери адреса и телефона"}`
      : r.state !== "created" ? "Няма етикет: направи товарителницата."
      : !r.printed ? `Етикетът не е принтиран (${r.number ?? ""}). Принтирай го и залепи на пратката.`
      : `Етикетът е готов (${r.number ?? ""}), но пратката още не е дадена в Еконт.`,
  }));
  for (const t of tasks) if (t.key.startsWith("7:") && !out.some((o) => o.ref === t.ref)) out.push({ ref: t.ref ?? "", name: t.customer ?? "", phone: t.phone, what: t.text });
  return out;
}
