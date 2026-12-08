// mail-policy: internal
// (internal: e-mails to Коко / Деивид only, Bulgarian; never a customer.)
// "За обаждане" notifications (owner 08.12.2026) - the server part. Rules: lib/confirm-calls.ts (who / when) and lib/call-plan.ts
// (the schedule). Reads orders only; writes nothing but its own "sent today" markers in health_status ("_ccm:<person>-<slot>").
import type { SupabaseClient } from "@supabase/supabase-js";
import { callPlan } from "./call-plan";
import { listFor, slotsNow, escalationText, type CallPerson, type ConfirmCall } from "./confirm-calls";
import { orderInScope } from "./staff-scope";
import { hasCardMoney } from "./payments";
import { isAutoPending } from "./auto-confirm-rules";
import { emailOf, sendMail } from "./pickup-calls-server";
import { sendTelegram } from "./telegram";
import { SITE_URL } from "./site";
import type { SplitOrder } from "./shipment-split";

const MAILED = "_ccm:";
const PANEL = `${SITE_URL}/lr-panel-v8m3q/orders?status=new`;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const sofiaDay = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Sofia" }).format(new Date(ms));

type Row = {
  id: number; order_ref: string | null; name: string | null; phone: string | null; status: string; created_at: string; items: unknown;
  call_attempts: number | null; call_attempt_times: string[] | null; last_attempt_at: string | null; excluded_from_stock: boolean | null;
  payment_method: string | null; payment_status: string | null; stripe_payment_intent: string | null; auto_confirm_state?: string | null;
};

/** Every order waiting in "За обаждане" (status new, last 30 days) with its person and plan. Card-paid / excluded orders are not called. */
export async function loadConfirmCalls(sb: SupabaseClient, now = Date.now()): Promise<ConfirmCall[]> {
  const since = new Date(now - 30 * 86_400_000).toISOString();
  const { data, error } = await sb.from("orders")
    .select("id, order_ref, name, phone, status, created_at, items, call_attempts, call_attempt_times, last_attempt_at, excluded_from_stock, payment_method, payment_status, stripe_payment_intent, auto_confirm_state")
    .eq("status", "new").gte("created_at", since).limit(1000);
  if (error) throw new Error(`orders: ${error.message}`);
  const out: ConfirmCall[] = [];
  for (const o of (data ?? []) as Row[]) {
    if (o.excluded_from_stock || hasCardMoney(o) || isAutoPending(o)) continue;
    const so = { items: Array.isArray(o.items) ? o.items : [] } as SplitOrder;
    const person: CallPerson = orderInScope("womens_jewelry", so) ? "Деивид" : "Коко";
    out.push({
      person, orderId: o.id, ref: o.order_ref ?? `#${o.id}`, name: o.name ?? "", phone: o.phone, createdMs: Date.parse(o.created_at),
      plan: callPlan(o.call_attempts ?? 0, o.created_at, (o.call_attempt_times ?? []).filter(Boolean), now, o.last_attempt_at),
    });
  }
  return out;
}

function listHtml(person: CallPerson, intro: string, list: ConfirmCall[]): string {
  const items = list.map((c) => {
    const tel = String(c.phone ?? "").replace(/[^\d+]/g, "");
    return `<li style="margin:0 0 12px"><b>${esc(c.ref)}</b>${c.name ? ` · ${esc(c.name)}` : ""}${tel ? ` · <a href="tel:${esc(tel)}">📞 ${esc(c.phone ?? "")}</a>` : ""}<br>
  ${c.plan.red ? "🔴 " : c.plan.color === "yellow" ? "🟡 " : ""}${esc(c.plan.label)}</li>`;
  }).join("\n");
  return `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#111">
<p>Здравей, ${esc(person)}!</p><p>${esc(intro)}</p><ol style="padding-left:20px">${items}</ol>
<p>Не вдига → натисни „Не вдига“ (веднъж на ден). Вдигне → „Потвърди“. „За обаждане“: <a href="${PANEL}">${PANEL}</a></p></div>`;
}

/** The morning list, "Не си звънял на" at 16:00 and the 18:00 Telegram. Each slot once a Sofia day; nothing when the list is empty. */
export async function runConfirmCallMails(sb: SupabaseClient, now = Date.now()): Promise<Record<string, unknown>> {
  const slots = slotsNow(now);
  if (!slots.length) return {};
  const today = sofiaDay(now);
  const keyOf = (s: { person: string; slot: string }) => `${MAILED}${s.person}-${s.slot}`;
  const { data: done } = await sb.from("health_status").select("key, detail").in("key", slots.map(keyOf));
  const sent = new Set(((done ?? []) as { key: string; detail: string | null }[]).filter((r) => r.detail === today).map((r) => r.key));
  const todo = slots.filter((s) => !sent.has(keyOf(s)));
  if (!todo.length) return {};
  const calls = await loadConfirmCalls(sb, now);
  const out: Record<string, unknown> = {};
  for (const s of todo) {
    const mark = () => sb.from("health_status").upsert({ key: keyOf(s), ok: true, title: "за обаждане: имейл/ескалация", detail: today, checked_at: new Date(now).toISOString() }, { onConflict: "key" });
    if (s.slot === "escalate") {
      const text = escalationText(calls, now);
      if (!text) { await mark(); continue; }
      const r = await sendTelegram(text);
      out.escalate = r.ok ? "sent" : r.error;
      if (r.ok) await mark();
      continue;
    }
    const person = s.person as CallPerson;
    const list = listFor(calls, person, s.slot, now);
    if (!list.length) { await mark(); continue; }
    const to = await emailOf(sb, person);
    if (!to) { out[`${person}-${s.slot}`] = "няма имейл"; continue; }
    const ok = s.slot === "morning"
      ? await sendMail(to, `Обаждания за потвърждение днес (${list.length})`, listHtml(person, `Днес трябва да звъннеш на ${list.length} ${list.length === 1 ? "клиент" : "клиенти"} за потвърждение на поръчка.`, list))
      : await sendMail(to, `Не си звънял на: ${list.length} ${list.length === 1 ? "поръчка" : "поръчки"}`, listHtml(person, `Още не си звънял на тези ${list.length} за потвърждение (жълти/червени в „За обаждане“):`, list));
    out[`${person}-${s.slot}`] = ok ? list.length : "грешка";
    if (ok) await mark();
  }
  return out;
}
