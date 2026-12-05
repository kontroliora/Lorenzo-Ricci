"use server";
// "Задачи за теб" (owner, 03.12.2026): Коко / Деивид see their own open tasks on top of every tab and press "Направено".
import { getAdminSession } from "@/lib/supabase/admin-db";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { loadTasks, markTaskDone, personOfGroup } from "@/lib/staff-tasks-server";

export type MyTask = { key: string; ref: string | null; customer: string | null; phone: string | null; text: string; urgent: boolean; reopened: boolean; since: number; person?: string;
  /** Непотърсена: days until it goes back (0 = any moment), else null */
  returnsInDays: number | null };

/** The signed-in staff member's open tasks; the owner gets everyone's (with the person, 05.12.2026); null for anyone else. */
export async function getMyTasks(): Promise<MyTask[] | null> {
  const me = await getAdminSession().catch(() => null);
  const owner = me?.role === "owner";
  const person = me?.role === "fulfillment" ? personOfGroup(me.shipGroup) : null;
  if (!person && !owner) return null;
  try {
    const { tasks } = await loadTasks(supabaseAdmin());
    return tasks.filter((t) => (owner || t.person === person) && t.status !== "done")
      .map((t) => ({ key: t.key, ref: t.ref, customer: t.customer, phone: t.phone, text: t.text, urgent: t.urgent, reopened: t.status === "reopened", since: t.firstSeenMs, returnsInDays: typeof t.returnsInDays === "number" ? t.returnsInDays : null, ...(owner ? { person: t.person } : {}) }));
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
