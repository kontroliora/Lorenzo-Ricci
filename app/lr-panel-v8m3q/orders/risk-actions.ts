"use server";

// Некоректни клиенти: panel actions. Every action writes a row into order_status_log (the existing history), with the
// signed-in admin's e-mail, so the history says who did it (Давид / Коко / ...).
import { revalidatePath } from "next/cache";
import { adminDb, getAdminSession } from "@/lib/supabase/admin-db";
import { orderInScope, staffGroupOf } from "@/lib/staff-scope";
import { isReturn, type OrderItem } from "@/lib/orders";
import { normPhone, bgDate } from "@/lib/customer-risk-shared";
import { checkCustomer, createReport, nekorektenConfigured, SOURCE, type ReportPayload } from "@/lib/nekorekten";

const ORDERS_PATH = "/lr-panel-v8m3q/orders";

type OrderRow = {
  id: number; order_ref: string | null; name: string | null; phone: string | null; email: string | null; status: string;
  return_kind?: string | null; total: number | null; created_at: string; items: OrderItem[] | null; source_site?: string | null; ship_country?: string | null;
};

/** The order, if this admin may see it (Коко / Деивид: his group only - same rule as the board, lib/staff-scope.ts). */
async function loadOrder(id: number): Promise<{ row: OrderRow } | { error: string }> {
  const me = await getAdminSession();
  if (!me) return { error: "Нямате достъп (влезте отново в панела)." };
  const { data, error } = await (await adminDb()).from("orders").select("*").eq("id", id).maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: "Поръчката не е намерена." };
  const row = data as OrderRow;
  if (me.role === "fulfillment" && !orderInScope(staffGroupOf(me.shipGroup), row as never)) return { error: "Поръчката не е намерена." };   // Коко / Деивид: his group only
  return { row };
}

async function audit(orderId: number, what: string, text: string): Promise<string | null> {
  const sb = await adminDb();
  const me = await getAdminSession();
  const { count } = await sb.from("order_status_log").select("order_id", { count: "exact", head: true }).eq("order_id", orderId);
  const { error } = await sb.from("order_status_log").insert({
    order_id: orderId, old_status: what, new_status: text.slice(0, 300),
    changed_by: me?.userId ?? null, changed_by_email: me?.email ?? null, change_number: (count ?? 0) + 1,
  });
  if (error) console.error("[risk] audit write failed:", error.message);
  return error ? `Записът в историята не успя: ${error.message}` : null;
}

/** "Провери отново": asks Nekorekten.com now (ignores the 7-day cache). */
export async function recheckExternal(orderId: number): Promise<{ ok: boolean; message: string }> {
  const o = await loadOrder(orderId);
  if ("error" in o) return { ok: false, message: o.error };
  if (!nekorektenConfigured()) return { ok: false, message: "Външната проверка не е настроена (липсва NEKOREKTEN_API_KEY във Vercel)." };
  const r = await checkCustomer(await adminDb(), o.row.phone, o.row.email, { force: true });
  revalidatePath(ORDERS_PATH);
  if (r.status === "checked") return { ok: true, message: `Nekorekten.com: ${r.count} доклад(а).` };
  return { ok: false, message: `Външна проверка: недостъпна${r.error ? ` (${r.error})` : ""}. Панелът работи нормално.` };
}

/** "Маркирай като некоректен" / "Премахни маркировката" - always with a note. */
export async function setCustomerFlag(orderId: number, flagged: boolean, note: string): Promise<string | null> {
  const t = String(note ?? "").trim().slice(0, 500);
  if (!t) return "Напишете бележка (защо).";
  const o = await loadOrder(orderId);
  if ("error" in o) return o.error;
  const norm = normPhone(o.row.phone);
  if (!norm) return "Поръчката няма телефон.";
  const me = await getAdminSession();
  const sb = await adminDb();
  const { error } = await sb.from("customer_flags").upsert(
    { phone_norm: norm, flagged, note: t, updated_by_email: me?.email ?? null, updated_at: new Date().toISOString() },
    { onConflict: "phone_norm" },
  );
  if (error) {
    console.error("[risk] flag write failed:", error.message);
    return /customer_flags|schema cache|does not exist/i.test(error.message)
      ? "Таблицата за маркировки още не е създадена (пуснете supabase/customer_risk.sql в Supabase)."
      : error.message;
  }
  const warn = await audit(orderId, "некоректен", `${flagged ? "маркиран като некоректен" : "маркировката премахната"}: ${t}`);
  revalidatePath(ORDERS_PATH);
  return warn;
}

// ── "Докладвай в Nekorekten" ────────────────────────────────────────────────
// Only for a parcel that came back (непотърсена / отказана), only the owner, only after the dialog showed exactly what goes out.

function splitName(name: string | null): { firstName?: string; lastName?: string } {
  const parts = String(name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return {};
  if (parts.length === 1) return { firstName: parts[0] };
  return { firstName: parts[0], lastName: parts[parts.length - 1] };
}

function defaultText(o: OrderRow): string {
  const what = o.return_kind === "refused" ? "Отказа пратка с наложен платеж в офиса на куриера" : "Не потърси пратка с наложен платеж от офиса на куриера";
  const amount = Number(o.total) > 0 ? ` на стойност €${Number(o.total).toFixed(2)}` : "";
  return `${what} (поръчка от ${bgDate(o.created_at)}${amount}). Пратката се върна и платихме доставката в двете посоки.`;
}

function buildPayload(o: OrderRow, text: string, includeEmail: boolean): ReportPayload | null {
  const norm = normPhone(o.phone);
  if (!norm) return null;
  const p: ReportPayload = { text: text.trim(), phone: norm, ...splitName(o.name) };
  if (includeEmail && o.email) p.email = o.email.trim();
  return p;
}

export type ReportPreview = { ok: true; payload: ReportPayload; defaultText: string; email: string | null; alreadySent: string | null } | { ok: false; message: string };

async function reportGate(orderId: number): Promise<{ row: OrderRow } | { error: string }> {
  const me = await getAdminSession();
  if (me?.role !== "owner") return { error: "Само собственикът може да докладва." };
  if (!nekorektenConfigured()) return { error: "Външната проверка не е настроена (липсва NEKOREKTEN_API_KEY във Vercel)." };
  const o = await loadOrder(orderId);
  if ("error" in o) return o;
  if (!isReturn(o.row.status)) return { error: "Докладва се само непотърсена или отказана пратка." };
  return o;
}

async function sentBefore(orderId: number): Promise<string | null> {
  const { data, error } = await (await adminDb()).from("external_reports_sent").select("sent_at, sent_by_email").eq("order_id", orderId).eq("source", SOURCE).limit(1);
  if (error) return null;
  const r = (data ?? [])[0] as { sent_at: string; sent_by_email: string | null } | undefined;
  return r ? `${bgDate(r.sent_at)}${r.sent_by_email ? ` (${r.sent_by_email.split("@")[0]})` : ""}` : null;
}

/** What WOULD be sent (shown in the dialog). Sends nothing. */
export async function previewNekorektenReport(orderId: number): Promise<ReportPreview> {
  const o = await reportGate(orderId);
  if ("error" in o) return { ok: false, message: o.error };
  const text = defaultText(o.row);
  const payload = buildPayload(o.row, text, false);
  if (!payload) return { ok: false, message: "Поръчката няма телефон." };
  return { ok: true, payload, defaultText: text, email: o.row.email?.trim() || null, alreadySent: await sentBefore(orderId) };
}

/** Sends the report - called ONLY by the dialog's confirm button. The payload is rebuilt here from the database (same builder). */
export async function sendNekorektenReport(orderId: number, text: string, includeEmail: boolean): Promise<{ ok: boolean; message: string }> {
  const o = await reportGate(orderId);
  if ("error" in o) return { ok: false, message: o.error };
  const t = String(text ?? "").trim();
  if (t.length < 10) return { ok: false, message: "Описанието е твърде кратко." };
  if (t.length > 2000) return { ok: false, message: "Описанието е твърде дълго." };
  const already = await sentBefore(orderId);
  if (already) return { ok: false, message: `Тази пратка вече е докладвана на ${already}.` };
  const payload = buildPayload(o.row, t, includeEmail);
  if (!payload) return { ok: false, message: "Поръчката няма телефон." };
  const r = await createReport(payload);
  const me = await getAdminSession();
  const sb = await adminDb();
  if (!r.ok) {
    console.error("[nekorekten] report failed:", r.error);
    return { ok: false, message: `Докладът НЕ е изпратен: ${r.error}` };
  }
  const log = await sb.from("external_reports_sent").insert({ order_id: orderId, phone: payload.phone, source: SOURCE, payload, response: r.json, sent_by_email: me?.email ?? null });
  if (log.error) console.error("[nekorekten] sent-log write failed:", log.error.message);
  const warn = await audit(orderId, "nekorekten", "докладван в Nekorekten.com");
  revalidatePath(ORDERS_PATH);
  return { ok: true, message: `Докладът е изпратен в Nekorekten.com.${warn ? ` ${warn}` : ""}` };
}

// ── "N сигнала" (owner 09.12.2026): the reports themselves, from the answer Nekorekten gave at the last check (external_risk_checks
// .raw_json - the cache; nothing is asked from Nekorekten here, "Провери отново" refreshes it). Owner, Коко, Деивид (his orders only).
// What their API gives per report (checked 09.12.2026 on 46 cached reports): date, the reporter's text, the city, the reporter
// (name / e-mail masked by them), photos (files), views, replies (children). "categories" was empty on all of them and the shop
// (siteUrl) almost always null - shown when present.
export type NekReport = {
  id: string; at: string | null; text: string; city: string | null; by: string | null; byEmail: string | null;
  shop: string | null; categories: string[]; photos: number; views: number | null; replies: string[];
  matchedBy: "телефон" | "имейл" | null; reportedName: string | null; reportedPhone: string | null; reportedEmail: string | null;
};

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

export async function nekorektenReports(orderId: number): Promise<{ ok: boolean; message?: string; checkedAt?: string | null; count?: number; reports: NekReport[] }> {
  const o = await loadOrder(orderId);
  if ("error" in o) return { ok: false, message: o.error, reports: [] };
  const norm = normPhone(o.row.phone);
  if (!norm) return { ok: false, message: "Няма телефон.", reports: [] };
  const { data, error } = await (await adminDb()).from("external_risk_checks").select("raw_json, checked_at, reports_count").eq("phone", norm).eq("source", SOURCE).maybeSingle();
  if (error) return { ok: false, message: error.message, reports: [] };
  const row = data as { raw_json: { items?: unknown[] } | null; checked_at: string | null; reports_count: number | null } | null;
  const items = Array.isArray(row?.raw_json?.items) ? (row!.raw_json!.items as Record<string, unknown>[]) : [];
  const myDigits = norm.replace(/\D/g, "");
  const myMail = String(o.row.email ?? "").trim().toLowerCase();
  const reports = items.map((it): NekReport => {
    const user = (it.user ?? {}) as Record<string, unknown>;
    const city = (it.city ?? {}) as Record<string, unknown>;
    const phone = str(it.phone);
    const visible = (phone ?? "").replace(/\*.*$/, "").replace(/\D/g, "");   // "+3598796*****" -> "3598796"
    const mail = str(it.email);
    const matchedBy = visible.length >= 6 && myDigits.startsWith(visible) ? "телефон" : mail && myMail && mail.toLowerCase() === myMail ? "имейл" : visible.length >= 6 ? "имейл" : null;
    const kids = Array.isArray(it.children) ? (it.children as Record<string, unknown>[]) : [];
    return {
      id: String(it.id ?? ""),
      at: str(it.createDate),
      text: str(it.text) ?? "",
      city: [str(city.name), str(city.region)].filter(Boolean).join(", ") || null,
      by: [str(user.firstName), str(user.lastName)].filter(Boolean).join(" ") || null,
      byEmail: str(user.email),
      shop: str(it.siteUrlMapped) ?? str(it.siteUrl) ?? str(it.facebookUrl),
      categories: Array.isArray(it.categories) ? (it.categories as unknown[]).map((c) => (typeof c === "string" ? c : str((c as Record<string, unknown>)?.name) ?? str((c as Record<string, unknown>)?.title) ?? JSON.stringify(c))).filter(Boolean) as string[] : [],
      photos: Array.isArray(it.files) ? it.files.length : 0,
      views: Number.isFinite(Number(it.views)) ? Number(it.views) : null,
      replies: kids.map((k) => str(k.text) ?? "").filter(Boolean),
      matchedBy,
      reportedName: [str(it.firstName), str(it.lastName)].filter(Boolean).join(" ") || null,
      reportedPhone: phone,
      reportedEmail: mail,
    };
  });
  reports.sort((a, b) => Date.parse(b.at ?? "") - Date.parse(a.at ?? ""));
  return { ok: true, checkedAt: row?.checked_at ?? null, count: row?.reports_count ?? reports.length, reports };
}
