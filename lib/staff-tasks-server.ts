// mail-policy: internal
// (internal: e-mails go to Коко / Деивид only, in Bulgarian; no customer ever gets one.)
// "Задачи за теб" - the server part (owner, 03.12.2026). Reads the shipment guard's stored problems (health_status "_sg:*") and its
// own memory (health_status "_st:<problem key>", "_stm:<person>" = the Sofia day of his last e-mail), and:
//   - gives each staff member his open tasks (the red block on top of every panel tab) and the owner all of them;
//   - "Направено" (markTaskDone);
//   - every 30 min (/api/cron/staff-tasks): the e-mails to Коко / Деивид, the escalation to the owner's Telegram group, and the
//     "Неизпълнени задачи" line for the 18:00 summary.
// Never touches an order, a parcel or Econt.
import type { SupabaseClient } from "@supabase/supabase-js";
import { Resend } from "resend";
import { readGuardState } from "./shipment-guard-server";
import { sendTelegram } from "./telegram";
import { queueDigest } from "./notify-digest";
import { SITE_URL } from "./site";
import { buildTasks, escalationDue, mailDue, isOpen, ageText, sofia, type GuardEntry, type Task, type TaskState, type StaffPerson } from "./staff-tasks";
import type { StaffGroup } from "./staff-scope";

const ST = "_st:";
const MAILED = "_stm:";
export const PANEL_URL = `${SITE_URL}/lr-panel-v8m3q/orders`;
export const personOfGroup = (g: StaffGroup | null | undefined): StaffPerson | null => (g === "koko" ? "Коко" : g === "womens_jewelry" ? "Деивид" : null);
const groupOfPerson = (p: StaffPerson): StaffGroup => (p === "Коко" ? "koko" : "womens_jewelry");
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

type Row = { key: string; detail: string | null; checked_at?: string };

export async function loadTasks(sb: SupabaseClient, now = Date.now()) {
  const { state: guard, lastRun } = await readGuardState(sb);
  let guardRunMs = 0;
  try { const d = JSON.parse(lastRun?.detail ?? "{}") as { at?: string; error?: string }; if (!d.error && d.at) guardRunMs = Date.parse(d.at) || 0; } catch { guardRunMs = 0; }
  const q = await sb.from("health_status").select("key, detail").like("key", "%st%:%");
  if (q.error) throw new Error(`health_status: ${q.error.message}`);
  const prev = new Map<string, TaskState>();
  const mailed = new Map<string, string>();
  for (const r of (q.data ?? []) as Row[]) {
    if (r.key.startsWith(ST)) { try { prev.set(r.key.slice(ST.length), JSON.parse(r.detail ?? "") as TaskState); } catch { /* broken row: new */ } }
    else if (r.key.startsWith(MAILED)) mailed.set(r.key.slice(MAILED.length), r.detail ?? "");
  }
  const entries: GuardEntry[] = [...guard].map(([key, s]) => ({ key, firstSeenMs: s.firstSeenMs, resolved: s.resolved, problem: s.problem }));
  const ids = [...new Set(entries.filter((e) => e.problem.task && e.problem.orderId != null).map((e) => e.problem.orderId as number))];
  const phones = new Map<number, string | null>();
  if (ids.length) {
    const o = await sb.from("orders").select("id, phone").in("id", ids);
    for (const r of (o.data ?? []) as { id: number; phone: string | null }[]) phones.set(r.id, r.phone);
  }
  const built = buildTasks(entries, prev, guardRunMs, now, phones);
  return { ...built, prev, mailed, guardRunMs };
}

async function saveStates(sb: SupabaseClient, prev: Map<string, TaskState>, next: Map<string, TaskState>) {
  const at = new Date().toISOString();
  const rows = [...next].map(([k, s]) => ({ key: `${ST}${k}`, ok: true, title: "задача", detail: JSON.stringify(s), checked_at: at }));
  if (rows.length) { const up = await sb.from("health_status").upsert(rows, { onConflict: "key" }); if (up.error) throw new Error(up.error.message); }
  const gone = [...prev.keys()].filter((k) => !next.has(k)).map((k) => `${ST}${k}`);
  if (gone.length) await sb.from("health_status").delete().in("key", gone);
}

/** "Направено": only the task's own person (or the owner). Hidden until the guard's next run says whether it really is fixed. */
export async function markTaskDone(sb: SupabaseClient, key: string, by: { person: StaffPerson | null; owner: boolean; email: string | null }): Promise<string | null> {
  const { tasks } = await loadTasks(sb);
  const t = tasks.find((x) => x.key === key);
  if (!t) return "Задачата вече я няма (оправена е).";
  if (!by.owner && t.person !== by.person) return "Тази задача не е твоя.";
  const s: TaskState = { ...t.state, doneAtMs: Date.now(), doneBy: by.email, reopenedAtMs: null };
  const up = await sb.from("health_status").upsert({ key: `${ST}${key}`, ok: true, title: "задача", detail: JSON.stringify(s), checked_at: new Date().toISOString() }, { onConflict: "key" });
  return up.error ? up.error.message : null;
}

// ── E-mail ───────────────────────────────────────────────────────────────────
async function emailOf(sb: SupabaseClient, person: StaffPerson): Promise<string | null> {
  const a = await sb.from("admin_users").select("user_id").eq("role", "fulfillment").eq("ship_group", groupOfPerson(person)).limit(1).maybeSingle();
  const uid = (a.data as { user_id?: string } | null)?.user_id;
  if (!uid) return null;
  const u = await sb.auth.admin.getUserById(uid);
  return u.data?.user?.email ?? null;
}

export function taskEmailHtml(person: StaffPerson, list: Task[], total: number, reminder: boolean): string {
  const items = list.map((t) => {
    const tel = String(t.phone ?? "").replace(/[^\d+]/g, "");
    return `<li style="margin:0 0 14px">
  <b>${esc(t.ref ?? "")}</b>${t.customer ? ` · ${esc(t.customer)}` : ""}${tel ? ` · <a href="tel:${esc(tel)}">📞 ${esc(t.phone ?? "")}</a>` : ""}<br>
  ${t.status === "reopened" ? `<b style="color:#c0392b">Още не е оправено.</b> ` : ""}${t.urgent ? "🔴 " : ""}${esc(t.text)}
</li>`;
  }).join("\n");
  return `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#111">
<p>Здравей, ${esc(person)}!</p>
<p>${reminder ? "Напомняне: тези задачи още чакат." : `Имаш ${total} ${total === 1 ? "задача" : "задачи"} за днес.`}</p>
<ol style="padding-left:20px">${items}</ol>
<p>Когато свършиш, натисни „Направено“ в панела: <a href="${PANEL_URL}">${PANEL_URL}</a></p>
</div>`;
}

async function sendTaskMail(to: string, subject: string, html: string): Promise<boolean> {
  const key = (process.env.RESEND_API_KEY ?? "").trim();
  if (!key) { console.warn("[staff-tasks] no RESEND_API_KEY"); return false; }
  const { error } = await new Resend(key).emails.send({ from: "Lorenzo Ricci <orders@lorenzo-ricci.com>", to: [to], subject, html });
  if (error) console.error("[staff-tasks] e-mail failed:", error);
  return !error;
}

// ── Telegram (owner + brother) ───────────────────────────────────────────────
export function escalationText(list: Task[], now: number): string {
  const lines = [`⏰ <b>Неизпълнени задачи (${list.length})</b>`];
  for (const t of list) {
    const since = new Date(t.firstSeenMs).toLocaleString("bg-BG", { timeZone: "Europe/Sofia", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
    lines.push(`\n<b>${esc(t.person)}</b> · ${esc(t.ref ?? "")}${t.customer ? ` · ${esc(t.customer)}` : ""}${t.status === "reopened" ? "\n❗ натиснал е „Направено“, но не е оправено" : ""}`);
    lines.push(`${esc(t.text)}`);
    lines.push(`стои от ${esc(since)} (${ageText(t.firstSeenMs, now)}) · <a href="${t.ref ? `${PANEL_URL}?order=${encodeURIComponent(t.ref)}` : PANEL_URL}">отвори</a>`);
  }
  return lines.join("\n").slice(0, 3900);
}

/** The cron (every 30 min). Returns what it did. */
export async function runStaffTasks(sb: SupabaseClient, now = Date.now()) {
  const { tasks, state, prev, mailed } = await loadTasks(sb, now);
  const today = sofia(now).day;
  const out: Record<string, unknown> = { tasks: tasks.length, open: tasks.filter(isOpen).length };

  // e-mails
  for (const person of ["Коко", "Деивид"] as StaffPerson[]) {
    const due = mailDue(person, tasks, now, mailed.get(person) ?? null);
    if (!due.length) continue;
    const to = await emailOf(sb, person);
    if (!to) { out[`mail_${person}`] = "няма имейл"; continue; }
    const total = tasks.filter((t) => t.person === person && isOpen(t)).length;
    const first = mailed.get(person) !== today;
    const ok = await sendTaskMail(to, `Задачи за днес (${total})`, taskEmailHtml(person, person === "Коко" || first ? tasks.filter((t) => t.person === person && isOpen(t)) : due, total, !first && person === "Деивид"));
    out[`mail_${person}`] = ok ? due.length : "грешка";
    if (!ok) continue;
    for (const t of person === "Коко" || first ? tasks.filter((x) => x.person === person && isOpen(x)) : due) { const s = state.get(t.key); if (s) s.lastMailedMs = now; }
    await sb.from("health_status").upsert({ key: `${MAILED}${person}`, ok: true, title: "задачи: последен имейл", detail: today, checked_at: new Date(now).toISOString() }, { onConflict: "key" });
  }

  // escalation to the owner's group
  const toEscalate = tasks.filter((t) => escalationDue(t, now));
  if (toEscalate.length) {
    const r = await sendTelegram(escalationText(toEscalate, now));
    out.escalated = r.ok ? toEscalate.length : `грешка: ${r.error}`;
    if (r.ok) for (const t of toEscalate) { const s = state.get(t.key); if (s) s.escalatedDay = today; }
  }

  // the 18:00 summary line (lib/health.ts sends the queue at 18:00)
  if (sofia(now).h === 17) {
    const n = (p: StaffPerson) => tasks.filter((t) => t.person === p && isOpen(t)).length;
    if (n("Коко") + n("Деивид") > 0) await queueDigest(sb, "staff-tasks", `Неизпълнени задачи: Коко ${n("Коко")}, Деивид ${n("Деивид")}`);
  }

  await saveStates(sb, prev, state);
  return out;
}
