// mail-policy: internal
// (internal: e-mails to Коко / Деивид only, Bulgarian; never a customer.)
// "Непотърсени" calls (owner 08.12.2026) - the server part. The call log of each waiting parcel lives in health_status "_pkc:<awb>"
// (no migration). The rules are pure in lib/pickup-calls.ts.
//   - recordPickupCall: "Звъннах" + the result -> the log, a history row on the order, and on "Отказва" a Telegram to the owner.
//   - runPickupCallMails (the staff-tasks cron, every 30 min): the morning list (Коко 08:30 Mon-Sat, Деивид 08:00), "Не си звъннал на"
//     (Деивид 15:00, Коко 16:00) and the 18:00 escalation to the owner's Telegram group - each once a Sofia day, only if any.
import type { SupabaseClient } from "@supabase/supabase-js";
import { Resend } from "resend";
import { econtPickupFacts } from "./pickup-facts";
import { pickupInfoOf } from "./partner/pickup";
import { pickupPlan, callHistoryText, sofiaDay, type PickupLog, type PickupCallEntry, type PickupOutcome, type PickupPlan } from "./pickup-calls";
import { sendTelegram } from "./telegram";
import { SITE_URL } from "./site";

const KEY = "_pkc:";
const MAILED = "_pkm:";
const PANEL = `${SITE_URL}/lr-panel-v8m3q/orders?status=uncollected`;
export type PickupPerson = "Коко" | "Деивид";
export const personOfShipGroup = (g: string | null | undefined): PickupPerson | null => (g === "partner" ? "Деивид" : g === "fulfillment" ? "Коко" : null);
const digits = (s: string | null | undefined) => String(s ?? "").replace(/\D/g, "");
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export async function readPickupLogs(sb: SupabaseClient, awbs: string[]): Promise<Map<string, PickupLog>> {
  const out = new Map<string, PickupLog>();
  const keys = [...new Set(awbs.map(digits).filter(Boolean))].map((a) => `${KEY}${a}`);
  for (let i = 0; i < keys.length; i += 200) {
    const { data } = await sb.from("health_status").select("key, detail").in("key", keys.slice(i, i + 200));
    for (const r of (data ?? []) as { key: string; detail: string | null }[]) {
      try { out.set(r.key.slice(KEY.length), JSON.parse(r.detail ?? "") as PickupLog); } catch { /* broken row: no calls */ }
    }
  }
  return out;
}

export type RecordInput = { orderId: number; awb: string; outcome: PickupOutcome; takeDay?: string | null; note?: string | null };
export type Caller = { email: string | null; name: string; person: PickupPerson | null; owner: boolean };

/** "Звъннах". The caller's access to the parcel is checked by the action (its group); here: the parcel must belong to the order. */
export async function recordPickupCall(sb: SupabaseClient, input: RecordInput, by: Caller, now = Date.now()): Promise<{ ok: boolean; message: string }> {
  const awb = digits(input.awb);
  if (!/^\d{10,14}$/.test(awb)) return { ok: false, message: "Няма номер на пратката." };
  if (!["will_take", "no_answer", "refuses", "other"].includes(input.outcome)) return { ok: false, message: "Избери резултат." };
  const takeDay = input.outcome === "will_take" ? String(input.takeDay ?? "").slice(0, 10) : null;
  if (input.outcome === "will_take" && !/^\d{4}-\d{2}-\d{2}$/.test(takeDay ?? "")) return { ok: false, message: "Кога ще я вземе?" };
  if (takeDay && takeDay < sofiaDay(now)) return { ok: false, message: "Датата е минала." };
  const note = String(input.note ?? "").trim().slice(0, 300) || null;
  if (input.outcome === "other" && !note) return { ok: false, message: "Напиши бележка." };

  const { data: o } = await sb.from("orders").select("id, order_ref, name, phone, tracking_number").eq("id", input.orderId).maybeSingle();
  if (!o) return { ok: false, message: "Поръчката не е намерена." };
  const { data: sh } = await sb.from("order_shipments").select("ship_group, tracking_number, econt_shipment_number").eq("order_id", input.orderId);
  const parcel = ((sh ?? []) as { ship_group: string; tracking_number: string | null; econt_shipment_number: string | null }[])
    .find((p) => digits(p.tracking_number) === awb || digits(p.econt_shipment_number) === awb);
  if (!parcel && digits((o as { tracking_number?: string | null }).tracking_number) !== awb) return { ok: false, message: "Пратката не е от тази поръчка." };
  if (!by.owner && parcel && personOfShipGroup(parcel.ship_group) !== by.person) return { ok: false, message: "Тази пратка не е твоя." };

  const prev = (await readPickupLogs(sb, [awb])).get(awb) ?? { calls: [] };
  // the same press twice (double click): one call
  const lastAt = Date.parse(prev.calls[prev.calls.length - 1]?.at ?? "");
  if (Number.isFinite(lastAt) && now - lastAt < 20_000) return { ok: true, message: "Записано." };
  const entry: PickupCallEntry = { at: new Date(now).toISOString(), by: by.name, outcome: input.outcome, takeDay, note };
  const next: PickupLog = { calls: [...prev.calls, entry] };
  const up = await sb.from("health_status").upsert({ key: `${KEY}${awb}`, ok: input.outcome !== "refuses", title: `непотърсена ${(o as { order_ref?: string }).order_ref ?? ""}`, detail: JSON.stringify(next), checked_at: entry.at }, { onConflict: "key" });
  if (up.error) return { ok: false, message: up.error.message };

  const line = callHistoryText(next.calls.length, by.name, now, entry);
  const { count } = await sb.from("order_status_log").select("order_id", { count: "exact", head: true }).eq("order_id", input.orderId);
  await sb.from("order_status_log").insert({ order_id: input.orderId, old_status: "непотърсена", new_status: line.slice(0, 300), changed_by: null, changed_by_email: by.email, change_number: (count ?? 0) + 1 });

  if (input.outcome === "refuses") {
    const ref = (o as { order_ref?: string }).order_ref ?? "";
    await sendTelegram(`📦 <b>Клиентът отказва да вземе пратката</b> · ${esc(ref)} · ${esc(String((o as { name?: string }).name ?? ""))}\nПратка ${awb} чака в офиса на Еконт. ${esc(by.name)} звъня: „Отказва“${note ? ` (${esc(note)})` : ""}.\nРеши какво правим. <a href="${SITE_URL}/lr-panel-v8m3q/orders?order=${encodeURIComponent(ref)}">отвори</a>`).catch(() => null);
  }
  return { ok: true, message: line };
}

// ── Who has to call today (the cron) ─────────────────────────────────────────
export type DueCall = { person: PickupPerson; orderId: number; ref: string; name: string; phone: string | null; awb: string; office: string; plan: PickupPlan; calledToday: boolean };

/** Every waiting parcel (shipped in the last 30 days, day 3+ at the office) with its plan. */
export async function loadPickupPlans(sb: SupabaseClient, now = Date.now()): Promise<DueCall[]> {
  const since = new Date(now - 30 * 86_400_000).toISOString();
  const { data: sh } = await sb.from("order_shipments").select("order_id, ship_group, status, tracking_number, econt_shipment_number")
    .eq("status", "shipped").gte("created_at", since).limit(2000);
  const parcels = ((sh ?? []) as { order_id: number; ship_group: string; tracking_number: string | null; econt_shipment_number: string | null }[])
    .map((p) => ({ ...p, awb: digits(p.tracking_number || p.econt_shipment_number) })).filter((p) => p.awb);
  if (!parcels.length) return [];
  const facts = await econtPickupFacts(parcels.map((p) => p.awb));
  const waiting = parcels.map((p) => ({ p, info: pickupInfoOf(facts.get(p.awb), now) })).filter((x) => x.info);
  if (!waiting.length) return [];
  const ids = [...new Set(waiting.map((x) => x.p.order_id))];
  const { data: ords } = await sb.from("orders").select("id, order_ref, name, phone, status, excluded_from_stock").in("id", ids);
  const byId = new Map(((ords ?? []) as { id: number; order_ref: string | null; name: string | null; phone: string | null; status: string; excluded_from_stock: boolean | null }[]).map((o) => [o.id, o]));
  const logs = await readPickupLogs(sb, waiting.map((x) => x.p.awb));
  const today = sofiaDay(now);
  const out: DueCall[] = [];
  for (const { p, info } of waiting) {
    const o = byId.get(p.order_id);
    const person = personOfShipGroup(p.ship_group);
    if (!o || !person || o.excluded_from_stock || o.status !== "shipped") continue;
    const log = logs.get(p.awb) ?? { calls: [] };
    out.push({ person, orderId: o.id, ref: o.order_ref ?? `#${o.id}`, name: o.name ?? "", phone: o.phone, awb: p.awb, office: info!.office,
      plan: pickupPlan(Date.parse(info!.since), log, now), calledToday: log.calls.some((c) => sofiaDay(Date.parse(c.at)) === today) });
  }
  return out;
}

const sofiaHM = (now: number) => {
  const p: Record<string, string> = {};
  for (const x of new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Sofia", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date(now))) p[x.type] = x.value;
  return { h: Number(p.hour) % 24, min: Number(p.minute), sun: p.weekday === "Sun", sat: p.weekday === "Sat" };
};

export async function emailOf(sb: SupabaseClient, person: PickupPerson): Promise<string | null> {
  const a = await sb.from("admin_users").select("user_id").eq("role", "fulfillment").eq("ship_group", person === "Коко" ? "koko" : "womens_jewelry").limit(1).maybeSingle();
  const uid = (a.data as { user_id?: string } | null)?.user_id;
  if (!uid) return null;
  return (await sb.auth.admin.getUserById(uid)).data?.user?.email ?? null;
}

function listHtml(person: PickupPerson, intro: string, list: DueCall[]): string {
  const items = list.map((c) => {
    const tel = String(c.phone ?? "").replace(/[^\d+]/g, "");
    return `<li style="margin:0 0 12px"><b>${esc(c.ref)}</b>${c.name ? ` · ${esc(c.name)}` : ""}${tel ? ` · <a href="tel:${esc(tel)}">📞 ${esc(c.phone ?? "")}</a>` : ""}<br>
  ${c.plan.urgent ? "🔴 " : ""}Ден ${c.plan.day} в ${esc(c.office)} · ${esc(c.plan.label)}</li>`;
  }).join("\n");
  return `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#111">
<p>Здравей, ${esc(person)}!</p><p>${esc(intro)}</p><ol style="padding-left:20px">${items}</ol>
<p>След всяко обаждане натисни „Звъннах“ в „Непотърсени“: <a href="${PANEL}">${PANEL}</a></p></div>`;
}

export async function sendMail(to: string, subject: string, html: string): Promise<boolean> {
  const key = (process.env.RESEND_API_KEY ?? "").trim();
  if (!key) return false;
  const { error } = await new Resend(key).emails.send({ from: "Lorenzo Ricci <orders@lorenzo-ricci.com>", to: [to], subject, html });
  if (error) console.error("[pickup-calls] e-mail failed:", error);
  return !error;
}

/** Morning list, "Не си звъннал на", 18:00 escalation. Each slot once a Sofia day (health_status "_pkm:<person>-<slot>"). */
export async function runPickupCallMails(sb: SupabaseClient, now = Date.now()): Promise<Record<string, unknown>> {
  const t = sofiaHM(now);
  const mins = t.h * 60 + t.min;
  const slots: { person: PickupPerson | "all"; slot: string; at: number }[] = [
    { person: "Деивид", slot: "morning", at: 8 * 60 },
    ...(t.sun ? [] : [{ person: "Коко" as const, slot: "morning", at: 8 * 60 + 30 }]),
    { person: "Деивид", slot: "missed", at: 15 * 60 },
    // Коко works Mon-Fri 09-19, Sat 09-13 (lib/staff-tasks.ts): no 16:00 e-mail on Saturday / Sunday
    ...(t.sun || t.sat ? [] : [{ person: "Коко" as const, slot: "missed", at: 16 * 60 }]),
    { person: "all", slot: "escalate", at: 18 * 60 },
  ];
  // a slot runs in its own hour (the cron comes every 30 min)
  const now1 = slots.filter((s) => mins >= s.at && mins < s.at + 60);
  if (!now1.length) return {};
  const today = sofiaDay(now);
  const { data: done } = await sb.from("health_status").select("key, detail").in("key", now1.map((s) => `${MAILED}${s.person}-${s.slot}`));
  const sent = new Set(((done ?? []) as { key: string; detail: string | null }[]).filter((r) => r.detail === today).map((r) => r.key));
  const todo = now1.filter((s) => !sent.has(`${MAILED}${s.person}-${s.slot}`));
  if (!todo.length) return {};
  const plans = await loadPickupPlans(sb, now);
  const out: Record<string, unknown> = {};
  for (const s of todo) {
    const mark = () => sb.from("health_status").upsert({ key: `${MAILED}${s.person}-${s.slot}`, ok: true, title: "непотърсени: имейл/ескалация", detail: today, checked_at: new Date(now).toISOString() }, { onConflict: "key" });
    if (s.slot === "escalate") {
      const lines: string[] = [];
      for (const p of (t.sun || t.sat ? ["Деивид"] : ["Коко", "Деивид"]) as PickupPerson[]) {
        const missed = plans.filter((c) => c.person === p && c.plan.dueToday && !c.calledToday);
        if (missed.length) lines.push(`<b>${p} не е звъннал на ${missed.length} непотърсени:</b>\n${missed.map((c) => `${esc(c.ref)} · ${esc(c.name)} · ден ${c.plan.day}`).join("\n")}`);
      }
      if (lines.length) { const r = await sendTelegram(`📦 ${lines.join("\n\n")}`.slice(0, 3900)); out.escalate = r.ok ? lines.length : r.error; if (r.ok) await mark(); }
      else await mark();
      continue;
    }
    const person = s.person as PickupPerson;
    const list = plans.filter((c) => c.person === person && c.plan.dueToday && !c.calledToday).sort((a, b) => Number(b.plan.urgent) - Number(a.plan.urgent) || b.plan.day - a.plan.day);
    if (!list.length) { await mark(); continue; }
    const to = await emailOf(sb, person);
    if (!to) { out[`${person}-${s.slot}`] = "няма имейл"; continue; }
    const ok = s.slot === "morning"
      ? await sendMail(to, `Непотърсени за днес (${list.length})`, listHtml(person, `Днес трябва да звъннеш за ${list.length} ${list.length === 1 ? "пратка, която чака" : "пратки, които чакат"} в офис на Еконт.`, list))
      : await sendMail(to, `Не си звъннал на ${list.length} непотърсени`, listHtml(person, `Още не си звъннал на ${list.length} от днешните непотърсени пратки.`, list));
    out[`${person}-${s.slot}`] = ok ? list.length : "грешка";
    if (ok) await mark();
  }
  return out;
}
