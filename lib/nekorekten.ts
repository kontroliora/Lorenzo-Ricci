// SERVER ONLY (reads NEKOREKTEN_API_KEY): never import from a client component.
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetch as undiciFetch, ProxyAgent, type Dispatcher } from "undici";
import { normPhone } from "./customer-risk-shared";
import { DEFAULT_AUTO_CONFIRM_START } from "./auto-confirm-rules";

/** AUTO_CONFIRM_START (env) as ISO, default 07.12.2026 00:00 Sofia. */
export function autoConfirmStartIso(): string {
  const v = (process.env.AUTO_CONFIRM_START ?? "").trim();
  const t = Date.parse(v || DEFAULT_AUTO_CONFIRM_START);
  return new Date(Number.isFinite(t) ? t : Date.parse(DEFAULT_AUTO_CONFIRM_START)).toISOString();
}

// Nekorekten.com API (official doc: https://nekorekten.com/bg/api/doc, read 27.11.2026). Only the two documented calls are used:
//   GET  https://api.nekorekten.com/api/v1/reports?phone=&email=&searchMode=one-of   -> { items: [...], count, ... }
//   POST https://api.nekorekten.com/api/v1/reports  { text (required), phone | email | siteUrl | facebookUrl (≥1), firstName, lastName }
// Auth: header "Api-Key: <key>". The key works ONLY from the IP addresses set on it at nekorekten.com (others get 403).
// Limits (free plan): 10 requests / minute, 100 searches / day -> we search once per NEW order and cache the answer 7 days.
// The key is server-only (NEKOREKTEN_API_KEY) and never leaves this file.

const BASE = "https://api.nekorekten.com";
const TIMEOUT_MS = 8_000;
export const CACHE_DAYS = 7;
const ERROR_BACKOFF_MS = 30 * 60_000;   // an automatic check does not retry a failed one for 30 min ("Провери отново" always does)
export const SOURCE = "nekorekten";

// ── Fixed outgoing IP (owner 28.11.2026): the key is whitelisted for QuotaGuard Static's two IPs, so ONLY the Nekorekten calls
// (and the health check's IP probe) go through QUOTAGUARDSTATIC_URL (http://user:pass@host:9293). Supabase, Econt, Resend, Stripe stay
// direct - they use the global fetch, this file uses undici's own fetch with the proxy as its dispatcher. Node runtime only.
// The agent is made ONCE per server instance (module scope), not per request. No URL -> a warning, and the call goes direct.
let proxyAgent: Dispatcher | null | undefined;   // undefined = not decided yet, null = no proxy
let proxyWarned = false;
export function proxyDispatcher(): Dispatcher | undefined {
  if (proxyAgent === undefined) {
    const url = (process.env.QUOTAGUARDSTATIC_URL ?? "").trim();
    try { proxyAgent = url ? new ProxyAgent(url) : null; } catch (e) {
      console.error("[nekorekten] QUOTAGUARDSTATIC_URL is not a valid proxy URL:", e instanceof Error ? e.message : e);
      proxyAgent = null;
    }
  }
  if (!proxyAgent && !proxyWarned) {
    proxyWarned = true;
    console.warn("[nekorekten] QUOTAGUARDSTATIC_URL missing/invalid - calling Nekorekten.com DIRECTLY (their IP whitelist will likely answer 403)");
  }
  return proxyAgent ?? undefined;
}
/** The proxy host for the health check - never the user/password. */
export function proxyHost(): string | null {
  try { const u = new URL((process.env.QUOTAGUARDSTATIC_URL ?? "").trim()); return `${u.hostname}:${u.port || "80"}`; } catch { return null; }
}

/** fetch through the fixed-IP proxy (when configured). */
export function proxiedFetch(url: string, init: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number } = {}) {
  return undiciFetch(url, {
    method: init.method ?? "GET", headers: init.headers, body: init.body,
    signal: AbortSignal.timeout(init.timeoutMs ?? TIMEOUT_MS), dispatcher: proxyDispatcher(),
  });
}

/** What went wrong, in the words the team reads (log + the panel's tooltip). */
export type FailKind = "ip" | "key" | "down" | "other";
export const FAIL_LABEL: Record<FailKind, string> = { ip: "IP не е в белия списък", key: "грешен ключ", down: "недостъпна", other: "грешка" };
export function failKindOfStatus(status: number): FailKind {
  return status === 403 ? "ip" : status === 401 ? "key" : status >= 500 ? "down" : "other";
}

const apiKey = () => (process.env.NEKOREKTEN_API_KEY ?? "").trim();
export const nekorektenConfigured = (): boolean => apiKey().length > 0;

/** Their phone format: the country code + number as one string, e.g. 359888888888. */
const apiPhone = (norm: string) => norm.replace(/^\+/, "");

// The stored/logged error always STARTS with the kind's label ("IP не е в белия списък · HTTP 403 · ..."), so the panel can tell them apart.
function errorText(status: number, body: unknown): string {
  const msg = body && typeof body === "object" && "message" in body ? String((body as { message: unknown }).message ?? "") : "";
  const why: Record<number, string> = { 400: "невалидна заявка", 405: "методът не се поддържа", 429: "достигнат лимит на заявките" };
  const kind = failKindOfStatus(status);
  return [kind === "other" ? why[status] ?? FAIL_LABEL.other : FAIL_LABEL[kind], `HTTP ${status}`, msg].filter(Boolean).join(" · ").slice(0, 300);
}

async function call(method: "GET" | "POST", path: string, body?: unknown, timeoutMs = TIMEOUT_MS): Promise<{ ok: true; json: Record<string, unknown> } | { ok: false; error: string }> {
  const key = apiKey();
  if (!key) return { ok: false, error: "NEKOREKTEN_API_KEY не е зададен" };
  try {
    const r = await proxiedFetch(BASE + path, {
      method,
      headers: { "Api-Key": key, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined, timeoutMs,
    });
    const json = await r.json().catch(() => null);
    if (!r.ok) return { ok: false, error: errorText(r.status, json) };
    if (!json || typeof json !== "object") return { ok: false, error: "празен отговор" };
    return { ok: true, json: json as Record<string, unknown> };
  } catch (e) {
    const name = e instanceof Error ? e.name : "";
    const detail = name === "TimeoutError" || name === "AbortError" ? `няма отговор за ${timeoutMs / 1000} s` : `мрежова грешка: ${e instanceof Error ? e.message : String(e)}`;
    return { ok: false, error: `${FAIL_LABEL.down} · ${detail}`.slice(0, 300) };
  }
}

/** Search the reports about this phone (and e-mail, either one matching). */
export async function searchReports(phoneNorm: string, email?: string | null, timeoutMs = TIMEOUT_MS): Promise<{ ok: true; count: number; json: Record<string, unknown> } | { ok: false; error: string }> {
  const q = new URLSearchParams({ phone: apiPhone(phoneNorm), itemsPerPage: "20" });
  const mail = String(email ?? "").trim().toLowerCase();
  if (mail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) { q.set("email", mail); q.set("searchMode", "one-of"); }
  const r = await call("GET", `/api/v1/reports?${q}`, undefined, timeoutMs);
  if (!r.ok) return r;
  const items = Array.isArray(r.json.items) ? r.json.items : [];
  const count = Number.isFinite(Number(r.json.count)) ? Number(r.json.count) : items.length;
  return { ok: true, count, json: r.json };
}

export type ReportPayload = { text: string; phone: string; firstName?: string; lastName?: string; email?: string };

/** Send ONE report. Only ever called from the panel after the owner confirmed the exact payload in the dialog. */
export async function createReport(p: ReportPayload): Promise<{ ok: true; json: Record<string, unknown> } | { ok: false; error: string }> {
  return call("POST", "/api/v1/reports", p);
}

/**
 * Check a customer and keep the answer in external_risk_checks. Without `force`, an answer younger than 7 days is reused
 * (no request), and a failure is not retried for 30 min. Never throws: a dead API only writes last_error.
 */
export async function checkCustomer(
  sb: SupabaseClient, phone: unknown, email?: string | null, opts: { force?: boolean; timeoutMs?: number; retryFailed?: boolean } = {},
): Promise<{ status: "cached" | "checked" | "failed" | "skipped"; count?: number; error?: string; checkedAt?: string }> {
  const norm = normPhone(phone);
  if (!norm) return { status: "skipped", error: "няма телефон" };
  if (!nekorektenConfigured()) return { status: "skipped", error: "NEKOREKTEN_API_KEY не е зададен" };
  try {
    const { data: prev } = await sb.from("external_risk_checks").select("reports_count, checked_at, last_error_at").eq("phone", norm).eq("source", SOURCE).maybeSingle();
    const p = prev as { reports_count: number | null; checked_at: string | null; last_error_at: string | null } | null;
    if (!opts.force && p) {
      if (p.checked_at && Date.now() - Date.parse(p.checked_at) < CACHE_DAYS * 86_400_000) return { status: "cached", count: p.reports_count ?? 0, checkedAt: p.checked_at };
      if (!opts.retryFailed && p.last_error_at && Date.now() - Date.parse(p.last_error_at) < ERROR_BACKOFF_MS) return { status: "skipped", error: "скорошна грешка" };
    }
    const r = await searchReports(norm, email, opts.timeoutMs);
    const now = new Date().toISOString();
    if (!r.ok) {
      console.error("[nekorekten] check failed:", r.error);
      const up = await sb.from("external_risk_checks").upsert({ phone: norm, source: SOURCE, last_error: r.error, last_error_at: now }, { onConflict: "phone,source" });
      if (up.error) console.error("[nekorekten] cache write failed:", up.error.message);
      return { status: "failed", error: r.error };
    }
    const up = await sb.from("external_risk_checks").upsert(
      { phone: norm, source: SOURCE, reports_count: r.count, raw_json: r.json, checked_at: now, last_error: null, last_error_at: null },
      { onConflict: "phone,source" },
    );
    if (up.error) console.error("[nekorekten] cache write failed:", up.error.message);
    return { status: "checked", count: r.count, checkedAt: now };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error("[nekorekten] check crashed:", error);
    return { status: "failed", error };
  }
}

// ── Automatic check of the whole call list (owner 07.12.2026) ────────────────────────────────────────────────
// Every order "Нова · за обаждане" gets its phone checked, without waiting for a new order. /api/cron/nekorekten-check runs this every
// 10 min: a few phones per run, spaced out (their limit is 10 requests/min), and only while today's search quota has room
// (read from GET /api/v1/api-keys/current/usage, which is not a search). Phones answered in the last 7 days are skipped.

/** Today's searches: used / limit (plan "Старт" = 100/day). null when it cannot be read. */
export async function searchQuota(): Promise<{ used: number; limit: number; plan: string | null } | null> {
  const r = await call("GET", "/api/v1/api-keys/current/usage");
  if (!r.ok) return null;
  const items = (r.json.items ?? {}) as { plan?: { name?: unknown }; searchRequests?: { used?: unknown; limit?: unknown } };
  const used = Number(items.searchRequests?.used), limit = Number(items.searchRequests?.limit);
  if (!Number.isFinite(used) || !Number.isFinite(limit)) return null;
  return { used, limit, plan: typeof items.plan?.name === "string" ? items.plan.name : null };
}

const QUOTA_RESERVE = 5;   // left for "Провери отново" by hand

/**
 * One quota for both (owner 07.12.2026): the check at every NEW order goes first. Nekorekten's limit is a ROLLING window ("100 за
 * последните 24 часа", found 07.12.2026 - not a day that resets at midnight), so the call-list cron always leaves room for a full
 * day of new orders (~46 COD a day) plus the hand reserve, whatever the hour. It only spends what is above that.
 */
export const NEW_ORDER_RESERVE = 60;
export function reserveForNewOrders(): number {
  return QUOTA_RESERVE + NEW_ORDER_RESERVE;
}

export type CallListRun = {
  waiting: number; checked: number; reported: number; failed: number; stopped?: string;
  quota?: { used: number; limit: number } | null;
};

export async function checkCallList(sb: SupabaseClient, opts: { max?: number; gapMs?: number } = {}): Promise<CallListRun> {
  const max = opts.max ?? 5, gap = opts.gapMs ?? 7_000;
  const out: CallListRun = { waiting: 0, checked: 0, reported: 0, failed: 0 };
  if (!nekorektenConfigured()) return { ...out, stopped: "NEKOREKTEN_API_KEY не е зададен" };

  // Orders from AUTO_CONFIRM_START on are checked by the auto-confirm flow (lib/auto-confirm.ts), first and with priority.
  const { data, error } = await sb.from("orders").select("phone, email, created_at").eq("status", "new").lt("created_at", autoConfirmStartIso()).order("created_at", { ascending: false }).limit(1000);
  if (error) throw new Error(error.message);
  const byPhone = new Map<string, { phone: string; email: string | null }>();   // newest order first
  for (const o of (data ?? []) as { phone: string | null; email: string | null }[]) {
    const n = normPhone(o.phone);
    if (n && !byPhone.has(n)) byPhone.set(n, { phone: o.phone ?? "", email: o.email });
  }
  if (!byPhone.size) return out;

  const { data: prev, error: e2 } = await sb.from("external_risk_checks").select("phone, checked_at, last_error_at").eq("source", SOURCE).in("phone", [...byPhone.keys()]);
  if (e2) throw new Error(e2.message);
  const now = Date.now();
  const fresh = new Set(((prev ?? []) as { phone: string; checked_at: string | null; last_error_at: string | null }[])
    .filter((p) => (p.checked_at && now - Date.parse(p.checked_at) < CACHE_DAYS * 86_400_000) || (p.last_error_at && now - Date.parse(p.last_error_at) < ERROR_BACKOFF_MS))
    .map((p) => p.phone));
  const todo = [...byPhone.entries()].filter(([n]) => !fresh.has(n));
  out.waiting = todo.length;
  if (!todo.length) return out;

  const q = await searchQuota();
  out.quota = q ? { used: q.used, limit: q.limit } : null;
  if (!q) return { ...out, stopped: "лимитът не може да се прочете" };
  const n = Math.min(max, todo.length, Math.max(0, q.limit - q.used - reserveForNewOrders()));
  if (n === 0) return { ...out, stopped: "дневният лимит е изчерпан" };

  for (let i = 0; i < n; i++) {
    await new Promise((r) => setTimeout(r, gap));   // also after the usage call: stays far under 10 requests/min
    const [, o] = todo[i];
    const r = await checkCustomer(sb, o.phone, o.email);
    if (r.status === "checked" || r.status === "cached") { out.checked++; if ((r.count ?? 0) > 0) out.reported++; }
    else if (r.status === "failed") {
      out.failed++;
      if (/HTTP 429|лимит|HTTP 40[13]/.test(r.error ?? "")) { out.stopped = r.error; break; }   // limit / key / IP: no point going on
    }
  }
  return out;
}
