// "За обаждане" notifications (owner 08.12.2026) - the PURE part: who gets what when. The schedule itself is lib/call-plan.ts;
// the server part (orders, e-mails, Telegram, the task bar) is lib/confirm-calls-server.ts.
//   - morning: the calls of the day -> e-mail Деивид 08:00, Коко 08:30 (+ "Задачи за теб" all day)
//   - 16:00: yellow / red left -> "Не си звънял на: …" to Коко / Деивид (Коко not on Saturday: he works 09-13)
//   - 18:00: yellow / red left -> the owner's Telegram group "Пропуснати обаждания: Коко N, Деивид N" + the list
//   Sunday: no calls, nothing is sent.
import { dueTodayAt, type CallPlan } from "./call-plan";

export type CallPerson = "Коко" | "Деивид";
export type ConfirmCall = { person: CallPerson; orderId: number; ref: string; name: string; phone: string | null; plan: CallPlan; createdMs: number };
export type CallSlot = { person: CallPerson | "all"; slot: "morning" | "missed" | "escalate"; at: number };

function sofiaClock(now: number) {
  const p: Record<string, string> = {};
  for (const x of new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Sofia", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date(now))) p[x.type] = x.value;
  return { mins: (Number(p.hour) % 24) * 60 + Number(p.minute), sun: p.weekday === "Sun", sat: p.weekday === "Sat" };
}

/** The slots whose hour it is now (the cron comes every 30 min; each slot is sent once a day by the server's marker). */
export function slotsNow(now: number): CallSlot[] {
  const t = sofiaClock(now);
  if (t.sun) return [];
  const all: CallSlot[] = [
    { person: "Деивид", slot: "morning", at: 8 * 60 },
    { person: "Коко", slot: "morning", at: 8 * 60 + 30 },
    { person: "Деивид", slot: "missed", at: 16 * 60 },
    ...(t.sat ? [] : [{ person: "Коко" as const, slot: "missed" as const, at: 16 * 60 }]),
    { person: "all", slot: "escalate", at: 18 * 60 },
  ];
  return all.filter((s) => t.mins >= s.at && t.mins < s.at + 60);
}

/** Yellow or red: a call that should have been made today (or earlier) and was not. */
export const notCalledYet = (p: CallPlan) => p.color === "red" || p.color === "yellow";

/** The list of one slot: the morning = every call of the day; 16:00 / 18:00 = the yellow / red ones left. Red first. */
export function listFor(calls: ConfirmCall[], person: CallPerson, slot: CallSlot["slot"], now: number): ConfirmCall[] {
  const pick = slot === "morning" ? (c: ConfirmCall) => dueTodayAt(c.plan, now) : (c: ConfirmCall) => notCalledYet(c.plan);
  return calls.filter((c) => c.person === person && pick(c))
    .sort((a, b) => Number(b.plan.red) - Number(a.plan.red) || a.createdMs - b.createdMs);
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** 18:00 Telegram: "Пропуснати обаждания: Коко N, Деивид N" + the list; null when nobody missed anything. */
export function escalationText(calls: ConfirmCall[], now: number): string | null {
  const k = listFor(calls, "Коко", "escalate", now), d = listFor(calls, "Деивид", "escalate", now);
  if (!k.length && !d.length) return null;
  const lines = (who: string, l: ConfirmCall[]) => (l.length ? `\n\n<b>${who}:</b>\n${l.map((c) => `${esc(c.ref)} · ${esc(c.name)} · ${esc(c.plan.label)}`).join("\n")}` : "");
  return `📞 <b>Пропуснати обаждания: Коко ${k.length}, Деивид ${d.length}</b>${lines("Коко", k)}${lines("Деивид", d)}`.slice(0, 3900);
}
