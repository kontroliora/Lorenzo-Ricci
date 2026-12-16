"use server";

// Econt товарителници on the orders board (owner, 27.11.2026) + the board's live refresh. Every role that sees the board may use
// these (Koko included); the fulfillment role only on orders it can see (same rule as the board, lib/fulfillment-filter.ts).
// Each action leaves a history row with WHO did it: label status changes through the DB trigger (supabase/econt_labels.sql),
// prints through logAction below.

import { staleBuildBlock } from "@/lib/latest-build";
import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminDb, getAdminSession, getAdminSessionForRead } from "@/lib/supabase/admin-db";
import { getOfficeList } from "@/lib/econt-offices";
import { officeLabel } from "@/lib/econt-label";
import { isRoOrder } from "@/lib/market";
import {
  createEcontLabel, cancelEcontLabel, createShipmentLabel, cancelShipmentLabel, labelMode, todaysLabels, mergeLabelPdfs, type LabelRow,
} from "@/lib/econt-shipping";
import { readShipment } from "@/lib/shipments";
import type { OrderItem } from "@/lib/orders";
import { orderVisible, parcelGroupOf, staffGroupOf } from "@/lib/staff-scope";
import { orderGroups } from "@/lib/shipment-split";
import { SENDER_GROUPS, type SenderGroup, type SenderRow, type DbAccount } from "@/lib/econt-shipping-core";

const ORDERS_PATH = "/lr-panel-v8m3q/orders";

// Коко / Деивид (fulfillment, owner 02.12.2026): only orders of HIS group (lib/staff-scope.ts). parcel: the action is on that one parcel,
// which must be his; without it the action is on the whole order's label(s), refused on a MIXED order (it would touch the other
// man's parcel: there each one uses his own parcel's buttons / "За пращане днес").
async function scopeBlock(ids: number[], parcel?: { ship_group: string } | null): Promise<string | null> {
  const session = await getAdminSession();
  if (!session) return "Нямате достъп (влезте отново в панела).";
  if (session.role !== "fulfillment") return null;
  const g = staffGroupOf(session.shipGroup);
  const want = [...new Set(ids)];
  if (!want.length) return null;
  const { data, error } = await (await adminDb()).from("orders").select("id, items, source_site").in("id", want);
  if (error) return "Поръчката не е намерена.";
  const rows = (data ?? []) as { items: OrderItem[] | null; source_site: string | null }[];
  // orderVisible: a mixed order is his too (his parcel only - checked right below; the whole order's label is refused further down)
  if (rows.length !== want.length || !rows.every((r) => orderVisible(g, r as never))) return "Поръчката не е намерена.";
  if (parcel) return parcel.ship_group === parcelGroupOf(g) ? null : "Пратката не е намерена.";
  if (rows.some((r) => orderGroups(r as never).length > 1)) return "Смесена поръчка: товарителницата е по пратки - ползвай бутоните на своята пратка или „За пращане днес“.";
  return null;
}

async function logAction(sb: SupabaseClient, orderId: number, what: string, detail: string): Promise<void> {
  const who = await getAdminSession();
  const { count } = await sb.from("order_status_log").select("order_id", { count: "exact", head: true }).eq("order_id", orderId);
  const { error } = await sb.from("order_status_log").insert({
    order_id: orderId, old_status: what, new_status: detail,
    changed_by: who?.userId ?? null, changed_by_email: who?.email ?? null, change_number: (count ?? 0) + 1,
  });
  if (error) console.error("[labels] log failed", orderId, error.message);
}

const offMsg = "Товарителниците от панела са изключени (ECONT_LABELS_MODE).";

// ── One order ────────────────────────────────────────────────────────────────

/** "Създай товарителница" / "Създай отново". retry: may take over a label stuck in 'pending' for > 5 minutes. */
export async function createLabel(id: number, retry = false, clientBuild?: string): Promise<{ ok: boolean; message: string }> {
  if (labelMode() === "off") return { ok: false, message: offMsg };
  { const denied = await scopeBlock([id]); if (denied) return { ok: false, message: denied }; }
  const r = await createEcontLabel(await adminDb(), id, { retryStale: retry, clientBuild });
  revalidatePath(ORDERS_PATH);
  return r.ok ? { ok: true, message: r.already ? `Вече има товарителница ${r.shipmentNumber}.` : `Създадена товарителница ${r.shipmentNumber}.` } : { ok: false, message: r.error };
}

/** "Анулирай товарителницата" (by hand). */
export async function cancelLabel(id: number): Promise<{ ok: boolean; message: string }> {
  { const denied = await scopeBlock([id]); if (denied) return { ok: false, message: denied }; }
  const r = await cancelEcontLabel(await adminDb(), id);
  revalidatePath(ORDERS_PATH);
  return { ok: r.ok, message: r.message || "Няма товарителница за анулиране." };
}

/** CHRONOBG office not recognised -> chosen by hand from Econt's list, then the label is made again. */
export async function setLabelOffice(id: number, code: string, andCreate = true, parcel?: { ship_group: string } | null): Promise<{ ok: boolean; message: string }> {
  { const denied = await scopeBlock([id], parcel); if (denied) return { ok: false, message: denied }; }
  const list = await getOfficeList();
  const office = list?.offices.find((o) => o.c === String(code).trim());
  if (!office) return { ok: false, message: "Няма такъв офис в списъка на Еконт." };
  const sb = await adminDb();
  // The chosen Econt office becomes the delivery address (as the checkout's picker writes it), so the label, the e-mails and the team
  // all see the same office; the old text (a Speedy office, a typo...) stays in the order's history.
  const { data: prev } = await sb.from("orders").select("address, city").eq("id", id).maybeSingle();
  const city = list?.cities.find((c) => c.i === office.i)?.n ?? null;
  const { error } = await sb.from("orders").update({ econt_office_code: office.c, courier: "econt", address: officeLabel(office), ...(city ? { city } : {}) }).eq("id", id);
  if (error) return { ok: false, message: error.message };
  const was = [(prev as { city?: string } | null)?.city, (prev as { address?: string } | null)?.address].filter(Boolean).join(", ");
  await logAction(sb, id, "офис на Еконт", `избран ${officeLabel(office)}${was ? ` (беше: ${was.slice(0, 200)})` : ""}`);
  return andCreate ? createLabel(id, true) : { ok: true, message: "" };
}

/** Office list for the manual pick (only the cities the order names first, then all - the picker filters client-side). */
export async function officeChoices(city: string | null): Promise<{ c: string; n: string; a: string }[]> {
  if (!(await getAdminSessionForRead())) return [];
  const list = await getOfficeList();
  if (!list) return [];
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const ids = new Set(list.cities.filter((c) => city && norm(c.n) === norm(city)).map((c) => c.i));
  const pick = ids.size ? list.offices.filter((o) => ids.has(o.i)) : list.offices;
  return pick.map((o) => ({ c: o.c, n: o.n, a: o.a }));
}

/** "Печат PDF": the link (Econt's) and a history row "печат". */
export async function labelPdf(id: number): Promise<{ ok: boolean; url?: string; message?: string }> {
  { const denied = await scopeBlock([id]); if (denied) return { ok: false, message: denied }; }
  const sb = await adminDb();
  const { data } = await sb.from("order_shipments").select("id, ship_group, status, econt_shipment_number, econt_label_pdf_url, econt_label_status").eq("order_id", id).eq("econt_label_status", "created").limit(1).maybeSingle();
  const row = data as { id: number; ship_group: string; status: string; econt_shipment_number?: string; econt_label_pdf_url?: string; econt_label_status?: string } | null;
  if (!row?.econt_label_pdf_url || row.econt_label_status !== "created") return { ok: false, message: "Няма PDF на товарителница." };
  await logAction(sb, id, "печат", `PDF на ${row.econt_shipment_number}`);
  return { ok: true, url: labelLink(row) };
}

// ── One PARCEL (a mixed order has two: Коко's and Деивид's, each with its own label) ──


export async function createParcelLabel(shipmentId: number, retry = false, clientBuild?: string): Promise<{ ok: boolean; message: string }> {
  if (labelMode() === "off") return { ok: false, message: offMsg };
  const ps = await readShipment(await adminDb(), shipmentId);
  if (!ps) return { ok: false, message: "Пратката не е намерена." };
  { const denied = await scopeBlock([ps.order_id], ps); if (denied) return { ok: false, message: denied }; }
  const r = await createShipmentLabel(await adminDb(), shipmentId, { retryStale: retry, clientBuild });
  revalidatePath(ORDERS_PATH);
  return r.ok ? { ok: true, message: r.already ? `Вече има товарителница ${r.shipmentNumber}.` : `Създадена товарителница ${r.shipmentNumber}.` } : { ok: false, message: r.error };
}

export async function cancelParcelLabel(shipmentId: number): Promise<{ ok: boolean; message: string }> {
  const ps = await readShipment(await adminDb(), shipmentId);
  if (!ps) return { ok: false, message: "Пратката не е намерена." };
  { const denied = await scopeBlock([ps.order_id], ps); if (denied) return { ok: false, message: denied }; }
  const r = await cancelShipmentLabel(await adminDb(), shipmentId);
  revalidatePath(ORDERS_PATH);
  return { ok: r.ok, message: r.message || "Няма товарителница за анулиране." };
}

export async function parcelPdf(shipmentId: number): Promise<{ ok: boolean; url?: string; message?: string }> {
  const sb = await adminDb();
  const s = await readShipment(sb, shipmentId);
  if (!s) return { ok: false, message: "Пратката не е намерена." };
  { const denied = await scopeBlock([s.order_id], s); if (denied) return { ok: false, message: denied }; }
  if (!s.econt_label_pdf_url || s.econt_label_status !== "created") return { ok: false, message: "Няма PDF на товарителница." };
  await logAction(sb, s.order_id, "печат", `PDF на ${s.econt_shipment_number}`);
  return { ok: true, url: labelLink(s) };
}

// Econt's own link is http:// and answers as a download: phones (Chrome) block an http download from our https page. A parcel still
// to ship opens through our route (https, same session checks); one already out gets Econt's link over https.
function labelLink(s: { id: number; ship_group: string; status: string; econt_label_pdf_url?: string | null }): string {
  if (s.status === "pending") return `/lr-panel-v8m3q/orders/labels-pdf?g=${s.ship_group === "partner" ? "womens_jewelry" : "main"}&ids=${s.id}`;
  return String(s.econt_label_pdf_url ?? "").replace(/^http:\/\//, "https://");
}

export async function setParcelOffice(shipmentId: number, code: string): Promise<{ ok: boolean; message: string }> {
  const ps = await readShipment(await adminDb(), shipmentId);
  if (!ps) return { ok: false, message: "Пратката не е намерена." };
  { const denied = await scopeBlock([ps.order_id], ps); if (denied) return { ok: false, message: denied }; }
  const r = await setLabelOffice(ps.order_id, code, false, ps);
  if (!r.ok) return r;
  return createParcelLabel(shipmentId, true);
}

// ── All of them ──────────────────────────────────────────────────────────────

/** "Създай товарителници за всички потвърдени": only those without one, one after another, X ok / Y errors. */
export async function createLabelsForConfirmed(clientBuild?: string): Promise<{ ok: boolean; message: string; errors: { ref: string; error: string }[] }> {
  { const stale = await staleBuildBlock(clientBuild); if (stale) return { ok: false, message: stale, errors: [] }; }
  if (labelMode() === "off") return { ok: false, message: offMsg, errors: [] };
  const session = await getAdminSession();
  if (!session) return { ok: false, message: "Нямате достъп.", errors: [] };
  const sb = await adminDb();
  // every confirmed order: createEcontLabel makes only the parcels that have no label yet
  const { data, error } = await sb.from("orders").select("*").eq("status", "confirmed").order("created_at", { ascending: true });
  if (error) return { ok: false, message: error.message, errors: [] };
  let rows = (data ?? []) as (LabelRow & { items: OrderItem[] | null })[];
  rows = rows.filter((o) => !isRoOrder(o) && !o.is_international && !o.excluded_from_stock);
  if (session.role === "fulfillment") return { ok: false, message: "Ползвай „За пращане днес“ (там са само твоите пратки).", errors: [] };
  let ok = 0;
  const errors: { ref: string; error: string }[] = [];
  for (const o of rows) {
    const r = await createEcontLabel(sb, o.id, { clientBuild });
    if (!r.ok && r.skipped && /Няма пратка за създаване/.test(r.error)) continue;   // every parcel already has its label
    if (r.ok) ok++;
    else errors.push({ ref: o.order_ref ?? `#${o.id}`, error: r.error });
  }
  revalidatePath(ORDERS_PATH);
  return { ok: errors.length === 0, message: rows.length ? `${ok} успешни / ${errors.length} грешки` : "Няма потвърдени поръчки без товарителница.", errors };
}

/** "Печат на всички днешни": one merged PDF of today's labels (base64), plus links for any that could not be merged. */
export async function todaysLabelsPdf(): Promise<{ ok: boolean; message: string; pdfBase64?: string; links: { ref: string; url: string }[] }> {
  const session = await getAdminSession();
  if (!session) return { ok: false, message: "Нямате достъп.", links: [] };
  const sb = await adminDb();
  let rows = await todaysLabels(sb);
  if (session.role === "fulfillment") return { ok: false, message: "Ползвай „За пращане днес“ (там са само твоите пратки).", links: [] };
  if (!rows.length) return { ok: false, message: "Днес няма създадени товарителници.", links: [] };
  const { pdf, failed } = await mergeLabelPdfs(rows);
  for (const o of rows) await logAction(sb, o.id, "печат", failed.includes(o) ? "общ PDF (линк)" : "общ PDF за деня");
  const links = failed.map((o) => ({ ref: o.order_ref ?? `#${o.id}`, url: o.econt_label_pdf_url ?? "" })).filter((l) => l.url);
  return {
    ok: !!pdf,
    message: pdf ? `${rows.length - failed.length} етикета в един PDF${failed.length ? `, ${failed.length} само като линк` : ""}.` : "PDF-ите не можаха да се обединят: ето линковете.",
    pdfBase64: pdf ? Buffer.from(pdf).toString("base64") : undefined,
    links,
  };
}

// ── Live refresh ─────────────────────────────────────────────────────────────

/**
 * A short fingerprint of "anything changed": the newest order update + the newest history row (panel and partner). The board
 * asks every 5 s and refreshes itself when it differs. It reveals nothing about which order changed, so it needs no scope filter
 * (Koko may refresh for a change on an order he cannot see - he still only gets his own orders).
 */
export async function boardVersion(): Promise<string> {
  if (!(await getAdminSessionForRead())) return "";
  const sb = await adminDb();
  const [o, l, p] = await Promise.all([
    sb.from("orders").select("updated_at").order("updated_at", { ascending: false, nullsFirst: false }).limit(1),
    sb.from("order_status_log").select("changed_at").order("changed_at", { ascending: false }).limit(1),
    sb.from("partner_status_log").select("changed_at").order("changed_at", { ascending: false }).limit(1),
  ]);
  const top = (r: { data: unknown }, k: string) => String(((r.data as Record<string, unknown>[] | null)?.[0] ?? {})[k] ?? "");
  return [top(o, "updated_at"), top(l, "changed_at"), top(p, "changed_at")].join("|");
}

// ── "Подател по групи" (owner only) ──────────────────────────────────────────
// The sender of each group of orders (supabase/shipping_senders.sql): office (from Econt's list), the person + phone, the Econt
// account. Every change is logged by the table's trigger with the owner's e-mail (shipping_senders_log). No deploy needed.

export type SenderEditRow = SenderRow & { office_name?: string | null };
export type SenderLogRow = { sender_group: string; old_row: Partial<SenderRow> | null; new_row: Partial<SenderRow> | null; changed_by_email: string | null; changed_at: string };

export async function getSenders(): Promise<{ ok: boolean; message?: string; rows: SenderEditRow[]; log: SenderLogRow[] }> {
  if ((await getAdminSession())?.role !== "owner") return { ok: false, message: "Само за собственика.", rows: [], log: [] };
  const sb = await adminDb();
  const { data, error } = await sb.from("shipping_senders").select("*");
  if (error) return { ok: false, message: /shipping_senders|schema cache|does not exist/i.test(error.message) ? "Таблицата още я няма: пусни supabase/shipping_senders.sql." : error.message, rows: [], log: [] };
  const list = await getOfficeList();
  const name = (c: string | null) => (c ? list?.offices.find((o) => o.c === c)?.n ?? null : null);
  const order = SENDER_GROUPS.map((g) => g.key);
  const rows = ((data ?? []) as SenderRow[]).sort((a, b) => order.indexOf(a.sender_group) - order.indexOf(b.sender_group))
    .map((r) => ({ ...r, office_name: name(r.econt_office_code) }));
  const lg = await sb.from("shipping_senders_log").select("sender_group, old_row, new_row, changed_by_email, changed_at").order("changed_at", { ascending: false }).limit(15);
  return { ok: true, rows, log: (lg.data ?? []) as SenderLogRow[] };
}

export async function saveSender(input: { group: SenderGroup; office: string; name: string; phone: string; account: DbAccount }): Promise<{ ok: boolean; message: string }> {
  const me = await getAdminSession();
  if (me?.role !== "owner") return { ok: false, message: "Само за собственика." };
  if (!SENDER_GROUPS.some((g) => g.key === input.group)) return { ok: false, message: "Непозната група." };
  const office = String(input.office ?? "").trim();
  const list = await getOfficeList();
  if (office && !list?.offices.some((o) => o.c === office)) return { ok: false, message: "Няма такъв офис в списъка на Еконт." };
  const name = String(input.name ?? "").trim().slice(0, 120);
  const phone = String(input.phone ?? "").trim().slice(0, 40);
  if (phone && phone.replace(/\D/g, "").length < 9) return { ok: false, message: "Телефонът изглежда непълен." };
  const account: DbAccount = input.group === "chronobg" ? "chronobg" : input.account === "partner" ? "partner" : "lr";
  const sb = await adminDb();
  const { error } = await sb.from("shipping_senders").upsert({
    sender_group: input.group, econt_office_code: office || null, sender_name: name || null, sender_phone: phone || null,
    econt_account: account, updated_by: me.email,
  }, { onConflict: "sender_group" });
  if (error) return { ok: false, message: error.message };
  return { ok: true, message: "Записано." };
}
