// mail-policy: internal
// (internal: one e-mail to the owner only, in Bulgarian; never to a customer, Коко or Деивид.)
// Morning label check (owner 04.12.2026, rule 3) - the server part. Every day at 07:00 (/api/cron/label-check): every label the panel
// made in the last 24 h is read back from Econt (getShipmentStatuses) and checked (lib/label-check-core.ts); every waybill in our Econt
// account of the last 24 h that the panel did not make is listed. An e-mail goes to the owner ONLY when something is wrong.
// READ-ONLY towards Econt and the orders.
import type { SupabaseClient } from "@supabase/supabase-js";
import { Resend } from "resend";
import { getRawStatuses, getMyAWB } from "./econt";
import { getOfficeList } from "./econt-offices";
import { hasCardMoney } from "./payments";
import { checkLabel, labelCheckEmail, type CheckParcel, type CheckStatus, type LabelIssue } from "./label-check-core";

const H24 = 24 * 3_600_000;

async function ownerEmail(sb: SupabaseClient): Promise<string | null> {
  const env = (process.env.LABEL_CHECK_EMAIL ?? "").trim();
  if (env) return env;
  const { data } = await sb.from("admin_users").select("user_id").eq("role", "owner").limit(1).maybeSingle();
  const id = (data as { user_id?: string } | null)?.user_id;
  if (!id) return null;
  const u = await sb.auth.admin.getUserById(id).catch(() => null);
  return u?.data?.user?.email ?? null;
}

/** One internal e-mail to the owner (Bulgarian). false = no key / no address / Resend refused. */
export async function emailOwner(sb: SupabaseClient, subject: string, html: string): Promise<boolean> {
  const key = process.env.RESEND_API_KEY;
  const to = await ownerEmail(sb);
  if (!key || !to) return false;
  const { error } = await new Resend(key).emails.send({ from: "Lorenzo Ricci <orders@lorenzo-ricci.com>", to: [to], subject, html: `<div style="font-family:Arial,sans-serif;font-size:14px;color:#0a0e1f">${html}</div>` });
  if (error) console.error("[label-check] owner e-mail:", error.message);
  return !error;
}

export type LabelCheckResult = { checked: number; issues: LabelIssue[]; outside: { awb: string; cod: number; phone: string }[]; mailed: boolean; to?: string | null; error?: string };

export async function runLabelCheck(sb: SupabaseClient, opts: { now?: number; send?: boolean } = {}): Promise<LabelCheckResult> {
  const now = opts.now ?? Date.now();
  const since = new Date(now - H24).toISOString();
  const { data, error } = await sb.from("order_shipments")
    .select("order_id, ship_group, mixed, status, cod_amount, shipping_amount, econt_shipment_number, econt_label_pdf_url, econt_label_created_at, econt_label_account, econt_label_status")
    .eq("econt_label_status", "created").not("econt_shipment_number", "is", null).neq("status", "cancelled").gte("econt_label_created_at", since);
  if (error) return { checked: 0, issues: [], outside: [], mailed: false, error: error.message };
  const parcels = ((data ?? []) as (CheckParcel & { order_id: number })[]).filter((p) => p.econt_label_account !== "demo" && p.econt_label_account !== "chronobg");
  const ids = [...new Set(parcels.map((p) => p.order_id))];
  const { data: ords } = ids.length ? await sb.from("orders").select("id, order_ref, name, payment_method, payment_status, stripe_payment_intent, source_site").in("id", ids) : { data: [] };
  const byId = new Map(((ords ?? []) as { id: number; order_ref: string | null; name: string | null; source_site: string | null; payment_method?: string | null; payment_status?: string | null; stripe_payment_intent?: string | null }[]).map((o) => [o.id, o]));
  const { data: senders } = await sb.from("shipping_senders").select("sender_group, econt_office_code");
  const officeOf = new Map(((senders ?? []) as { sender_group: string; econt_office_code: string | null }[]).map((r) => [r.sender_group, String(r.econt_office_code ?? "").trim()]));
  const list = await getOfficeList().catch(() => null);
  const aps = new Set((list?.offices ?? []).filter((x) => x.t === "a").map((x) => x.c));
  const statuses = parcels.length ? await getRawStatuses(parcels.map((p) => p.econt_shipment_number)).catch(() => new Map()) : new Map();

  const issues: LabelIssue[] = [];
  for (const p of parcels) {
    const o = byId.get(p.order_id);
    if (!o) continue;
    const order = { order_ref: o.order_ref, name: o.name, paidOnline: hasCardMoney(o), source_site: o.source_site };
    const office = officeOf.get(p.ship_group === "partner" ? "womens_jewelry" : "main") || null;
    const st = (statuses.get(String(p.econt_shipment_number).replace(/\D/g, "")) ?? null) as CheckStatus | null;
    const problems = checkLabel(p, order, st, office, aps);
    if (problems.length) issues.push({ awb: p.econt_shipment_number, ref: o.order_ref, name: o.name, problems });
  }

  // waybills in OUR Econt account made in the last 24 h that the panel does not know (made by hand in Econt's app)
  const outside: LabelCheckResult["outside"] = [];
  const day = (t: number) => new Date(t).toISOString().slice(0, 10);
  const mine = await getMyAWB(day(now - H24), day(now), "sender").catch(() => [] as Awaited<ReturnType<typeof getMyAWB>>);
  const fresh = mine.filter((w) => Number(w.createdDate) >= now - H24 && !/анулир|cancel/i.test(String(w.status ?? "")));
  if (fresh.length) {
    const nums = fresh.map((w) => String(w.shipmentNumber).replace(/\D/g, ""));
    const known = new Set<string>();
    for (const col of ["econt_shipment_number", "tracking_number"] as const) {
      const { data: k } = await sb.from("order_shipments").select(col).in(col, nums);
      for (const r of (k ?? []) as Record<string, string | null>[]) if (r[col]) known.add(String(r[col]).replace(/\D/g, ""));
    }
    for (const w of fresh) { const a = String(w.shipmentNumber).replace(/\D/g, ""); if (!known.has(a)) outside.push({ awb: a, cod: Number(w.cdAmount) || 0, phone: String(w.receiverPhone ?? "") }); }
  }

  const mail = labelCheckEmail(issues, outside, parcels.length);
  let mailed = false, to: string | null = null;
  if (mail && opts.send !== false) {
    const key = process.env.RESEND_API_KEY;
    to = await ownerEmail(sb);
    if (key && to) {
      const { error: e } = await new Resend(key).emails.send({ from: "Lorenzo Ricci <orders@lorenzo-ricci.com>", to: [to], subject: mail.subject, html: mail.html });
      mailed = !e;
      if (e) console.error("[label-check] e-mail:", e.message);
    }
  }
  await sb.from("health_status").upsert({ key: "_label_check", ok: !mail, title: "Сутрешна проверка на товарителниците", detail: JSON.stringify({ at: new Date(now).toISOString(), checked: parcels.length, issues, outside, mailed, send: opts.send !== false }), checked_at: new Date(now).toISOString() }, { onConflict: "key" });
  return { checked: parcels.length, issues, outside, mailed, to };
}
