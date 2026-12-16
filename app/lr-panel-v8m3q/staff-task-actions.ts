"use server";
// "Задачи за теб" (owner, 03.12.2026): Коко / Деивид see their own open tasks on top of every tab and press "Направено".
import { getAdminSession, getAdminSessionForRead } from "@/lib/supabase/admin-db";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { loadTasks, markTaskDone, personOfGroup } from "@/lib/staff-tasks-server";
import { loadConfirmCalls } from "@/lib/confirm-calls-server";
import { dueTodayAt } from "@/lib/call-plan";

export type MyTask = { key: string; ref: string | null; customer: string | null; phone: string | null; text: string; urgent: boolean; reopened: boolean; since: number; person?: string;
  /** Непотърсена: days until it goes back (0 = any moment), else null */
  returnsInDays: number | null;
  /** a call of "За обаждане" (owner 08.12.2026): no ✓ - it goes away with „Не вдига“ / „Потвърди“ / „Отказана“ on the card */
  call?: boolean };

/** The signed-in staff member's open tasks; the owner gets everyone's (with the person, 05.12.2026); null for anyone else. */
export async function getMyTasks(): Promise<MyTask[] | null> {
  const me = await getAdminSessionForRead().catch(() => null);
  const owner = me?.role === "owner";
  const person = me?.role === "fulfillment" ? personOfGroup(me.shipGroup) : null;
  if (!person && !owner) return null;
  try {
    const { tasks } = await loadTasks(supabaseAdmin());
    const guard: MyTask[] = tasks.filter((t) => (owner || t.person === person) && t.status !== "done")
      .map((t) => ({ key: t.key, ref: t.ref, customer: t.customer, phone: t.phone, text: t.text, urgent: t.urgent, reopened: t.status === "reopened", since: t.firstSeenMs, returnsInDays: typeof t.returnsInDays === "number" ? t.returnsInDays : null, ...(owner ? { person: t.person } : {}) }));
    // the calls of the day (owner 08.12.2026, lib/call-plan.ts): red / yellow / new orders due today, not called yet today
    const now = Date.now();
    const calls: MyTask[] = (await loadConfirmCalls(supabaseAdmin(), now).catch(() => []))
      .filter((c) => (owner || c.person === person) && dueTodayAt(c.plan, now))
      .sort((a, b) => Number(b.plan.red) - Number(a.plan.red) || a.createdMs - b.createdMs)
      .map((c) => ({ key: `call:${c.orderId}`, ref: c.ref, customer: c.name, phone: c.phone, text: c.plan.label, urgent: c.plan.red, reopened: false, since: c.createdMs, returnsInDays: null, call: true, ...(owner ? { person: c.person } : {}) }));
    return [...guard, ...calls];
  } catch (e) {
    console.error("[staff-tasks] load failed:", e instanceof Error ? e.message : e);
    return [];
  }
}

export async function doneTask(key: string): Promise<string | null> {
  const me = await getAdminSession().catch(() => null);
  if (!me) return "Не си влязъл.";
  return markTaskDone(supabaseAdmin(), String(key).slice(0, 120), { person: me.role === "fulfillment" ? personOfGroup(me.shipGroup) : null, owner: me.role === "owner", email: me.email });
}
