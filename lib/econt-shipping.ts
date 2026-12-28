// Econt товарителници from the panel (owner, 27.11.2026) - the server part. The pure builder is lib/econt-shipping-core.ts.
//
// MODE (env ECONT_LABELS_MODE):
//   unset / anything else = OFF: nothing is created, the panel hides the buttons, confirming an order does not call Econt.
//   "demo" = demo.econt.com with the demo login (ECONT_DEMO_USER / ECONT_DEMO_PASS, else Econt's public test account).
//   "live" = the real Econt accounts: ours (ECONT_USER / ECONT_PASS), CHRONOBG (CHRONOBG_ECONT_USERNAME / _PASSWORD),
//            partner (PARTNER_ECONT_USER / _PASS). Never a fallback between them.
//
// SENDER: per group of orders (table shipping_senders, edited by the owner in the panel): main / womens_jewelry / chronobg.
// The group decides the office, the person who hands it over and the Econt account. A group without a sender = error, never
// another group's sender. The account that made a label is stored on the order (econt_label_account): cancel / status use it.
//
// SAFETY
//  - Idempotent: an order with an econt_shipment_number never gets a second one. The claim is ONE conditional UPDATE
//    (none|error|cancelled -> pending, while status = 'confirmed'), so two clicks / two people / the auto-trigger and a button
//    can never both reach Econt for the same order. A 'pending' older than 5 minutes is stale (the server died mid-way) and may
//    be claimed again ONLY from the "Създай отново" button (retryStale) - it may already exist in Econt, the error says so.
//  - The status is checked on the server: a cancelled / not-confirmed order is refused (labelBlockReason).
//  - Race: if the order is cancelled while its label is being created, the new label is deleted in Econt straight away.
//  - Every status change of the label writes a history row with WHO (trigger trg_log_econt_label, supabase/econt_labels.sql).
//  - (02.12.2026) No answer from Econt on "create" = the parcel stays 'pending' (never 'error'): the label may exist there, so no click
//    or bulk button can make a second one. A typed Speedy / Box Now / ... office is an error, never matched to an Econt office.
//    A confirmed order that cannot get a label (no phone, card money missing...) gets the reason on its parcel, not a silent skip.
//    LIVE only: a new label error, or a cancelled order whose parcel Econt already took, is a Telegram line to the owner.

import { after } from "next/server";
import { queueDigest } from "./notify-digest";
import { SITE_URL } from "./site";
import { resolveCity, parseAddress, addressShapes, normPlace, SUSPENDED, SUSPENDED_GAVE_UP, BAD_EMAIL, ADDRESS_ERROR, type CityPick } from "./econt-address";
import { getEcontCities, getPlaceNames } from "./econt-nomenclature";
import { staleBuildBlock } from "./latest-build";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getEcontAuth, getRawStatuses } from "./econt";
import { sendTelegram } from "./telegram";
import { getOfficeList } from "./econt-offices";
import { allProducts } from "./products";
import { sofiaDay, sofiaMidnight, shiftDay } from "./sofia-time";
import { ensureShipments, readShipment, readShipments, syncOrderFromShipments, type ShipmentRow } from "./shipments";
import { claimLabel } from "./label-claim";
import { emailOwner } from "./label-check";
import { CONTENTS_FALLBACK, CONTENTS_SINCE } from "./label-contents";
import { customerPaysDelivery, customerPaysFor, freeShippingOf, receiverGroupOf, splitOrder, SHIP_GROUP_LABEL, type ShipGroupKey, type SplitOrder } from "./shipment-split";
import { hasCardMoney } from "./payments";
import {
  type ResolvedAddress, BANK_SINCE, validateEcontPayload, payloadProblemText, type PayloadContext, pregledProblem, pregledIgnored, PREGLED_SINCE, TEST_ALL_SINCE, payerProblem, labelCodOf, codAmountOf, buildLabel, chronobgSenderLeak, codMismatch, econtErrorText, isOfficeDelivery, notForEcont, otherCourierIn, OTHER_COURIER_ERROR, labelBlockReason, matchOffice, officeCodeOf, senderGroupOf, senderGroupOfShipment, senderProblem,
  accountOfDb, dbOfAccount, NO_SENDER, NP_NOT_BANK, RECEIVER_PAYS_COD, ACCOUNT_LABEL, OUR_COMPANY, type EcontAccount, type LabelOrder, type Sender, type SenderGroup, type SenderRow,
} from "./econt-shipping-core";

export type LabelMode = "off" | "demo" | "live";
export const labelMode = (): LabelMode => {
  const m = (process.env.ECONT_LABELS_MODE ?? "").trim().toLowerCase();
  return m === "live" ? "live" : m === "demo" ? "demo" : "off";
};

const BASES: Record<Exclude<LabelMode, "off">, string> = {
  live: "https://ee.econt.com/services",
  demo: "https://demo.econt.com/ee/services",
};
// Econt's own published test account for demo.econt.com (not a secret: it is in Econt's API documentation).
const ECONT_PUBLIC_DEMO = { user: "iasp-dev", pass: "1Asp-dev" };

function authFor(account: EcontAccount, mode: Exclude<LabelMode, "off">): { header: string; available: boolean } {
  const basic = (u: string, p: string) => ({ header: "Basic " + Buffer.from(`${u}:${p}`).toString("base64"), available: !!(u && p) });
  if (mode === "demo") return basic(process.env.ECONT_DEMO_USER || ECONT_PUBLIC_DEMO.user, process.env.ECONT_DEMO_PASS || ECONT_PUBLIC_DEMO.pass);
  if (account === "partner") return basic(process.env.PARTNER_ECONT_USER ?? "", process.env.PARTNER_ECONT_PASS ?? "");
  return getEcontAuth(account);
}

const ENV_HINT: Record<EcontAccount, string> = {
  "lorenzo-ricci": "ECONT_USER / ECONT_PASS",
  chronobg: "CHRONOBG_ECONT_USERNAME / CHRONOBG_ECONT_PASSWORD",
  partner: "PARTNER_ECONT_USER / PARTNER_ECONT_PASS",
};

class EcontCallError extends Error {
  /** true = we cannot tell whether Econt did it (no answer / timeout / unreadable answer): a "create" may already exist there. */
  readonly ambiguous: boolean;
  constructor(message: string, ambiguous = false) { super(message); this.ambiguous = ambiguous; }
}

async function econtCall<T>(account: EcontAccount, path: string, body: unknown): Promise<T> {
  const mode = labelMode();
  if (mode === "off") throw new EcontCallError("Товарителниците от панела са изключени (ECONT_LABELS_MODE).");
  const auth = authFor(account, mode);
  if (!auth.available) throw new EcontCallError(`Липсват данни за Еконт акаунта на ${ACCOUNT_LABEL[account]} (${ENV_HINT[account]}).`);
  let r: Response;
  try {
    r = await fetch(`${BASES[mode]}/${path}.json`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: auth.header },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(25_000),
    });
  } catch {
    throw new EcontCallError("Еконт не отговаря. Опитай пак след минута.", true);
  }
  if (r.status === 401 || r.status === 403) throw new EcontCallError(`Еконт отказа достъп: грешно потребителско име/парола за акаунта на ${ACCOUNT_LABEL[account]}.`);
  const text = await r.text();
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new EcontCallError(`Еконт върна неочакван отговор (HTTP ${r.status}).`, r.status >= 500 || r.ok); }
  const d = data as { type?: string; message?: string };
  if (!r.ok || (d && typeof d.type === "string" && /^Ex/.test(d.type))) throw new EcontCallError(econtErrorText(data));
  return data as T;
}

// ── Sender: the group's row (shipping_senders) + the company from the Econt account's profile ──

const profileCache = new Map<string, { at: number; client: Sender["client"] }>();

/** The company that sends (the Econt account's profile), cached an hour per account. */
async function companyOf(account: EcontAccount): Promise<Sender["client"]> {
  const key = `${labelMode()}:${account}`;
  const hit = profileCache.get(key);
  if (hit && Date.now() - hit.at < 3_600_000) return hit.client;
  type Profile = { client?: { name?: string; phones?: string[]; email?: string } };
  const data = await econtCall<{ profiles?: Profile[] }>(account, "Profile/ProfileService.getClientProfiles", {});
  const p = data.profiles?.[0];
  if (!p?.client?.name) throw new EcontCallError(`Еконт акаунтът на ${ACCOUNT_LABEL[account]} няма профил на подател.`);
  const client = { name: p.client.name, phones: (p.client.phones ?? []).filter(Boolean).slice(0, 1), ...(p.client.email ? { email: p.client.email } : {}) };
  profileCache.set(key, { at: Date.now(), client });
  return client;
}

// ── Cash on delivery paid out BY BANK (owner 04.12.2026, URGENT) ──────────────
// Econt pays a label's COD out the way its services.cdPayOptionsTemplate says (an agreement "CD…" of the SENDING account); without it,
// in cash. Our agreement: env ECONT_LR_CD_AGREEMENT, else the ONE "bank" agreement in our Econt profile (getClientProfiles). CHRONOBG /
// partner: their own env / profile only - never another account's number. Econt itself refuses an unknown number or a sender name that
// is not the agreement's holder.
const AGREEMENT_ENV: Record<EcontAccount, string> = { "lorenzo-ricci": "ECONT_LR_CD_AGREEMENT", chronobg: "CHRONOBG_ECONT_CD_AGREEMENT", partner: "PARTNER_ECONT_CD_AGREEMENT" };
const agreementCache = new Map<string, { at: number; v: { num: string | null; holder: string | null; why?: string } }>();
export async function cdAgreementOf(account: EcontAccount): Promise<{ num: string | null; holder: string | null; why?: string }> {
  const env = (process.env[AGREEMENT_ENV[account]] ?? "").trim();
  if (env && labelMode() === "live") return { num: env, holder: null };
  const key = `${labelMode()}:${account}`;
  const hit = agreementCache.get(key);
  if (hit && Date.now() - hit.at < 3_600_000) return hit.v;
  type Opt = { num?: string; method?: string; client?: { name?: string } | null };
  let v: { num: string | null; holder: string | null; why?: string };
  try {
    const data = await econtCall<{ profiles?: { client?: { name?: string }; cdPayOptions?: Opt[] }[] }>(account, "Profile/ProfileService.getClientProfiles", {});
    const banks = (data.profiles ?? []).flatMap((p) => (p.cdPayOptions ?? []).map((o) => ({ ...o, holder: o.client?.name ?? p.client?.name ?? null }))).filter((o) => String(o.method ?? "").toLowerCase() === "bank" && String(o.num ?? "").trim());
    v = banks.length === 1 ? { num: String(banks[0].num).trim(), holder: banks[0].holder ?? null }
      : { num: null, holder: null, why: banks.length ? `в Еконт има ${banks.length} споразумения за банков път (${banks.map((b) => b.num).join(", ")}): задай ${AGREEMENT_ENV[account]} във Vercel` : `в Еконт профила няма споразумение за изплащане на НП по банков път: задай ${AGREEMENT_ENV[account]} във Vercel` };
  } catch (e) { return { num: null, holder: null, why: `Еконт профилът не се прочете: ${e instanceof Error ? e.message : String(e)}` }; }
  agreementCache.set(key, { at: Date.now(), v });
  return v;
}

/** The sender row of a group; null when the table / row is missing (= "Няма зададен подател"). */
export async function readSender(sb: SupabaseClient, group: SenderGroup): Promise<SenderRow | null> {
  const { data, error } = await sb.from("shipping_senders").select("*").eq("sender_group", group).maybeSingle();
  if (error) { console.error("[econt-shipping] shipping_senders:", error.message); return null; }
  return (data as SenderRow) ?? null;
}

async function senderOf(row: SenderRow, account: EcontAccount): Promise<Sender> {
  const agent = { name: String(row.sender_name).trim(), phones: [String(row.sender_phone).trim()] };
  // OUR account: the sender is always the company, fixed (whatever the Econt profile is called); the group's person is only the
  // contact person / who hands it over, and the company's phone on the label is that person's. CHRONOBG / partner: their own profile.
  const client = account === "lorenzo-ricci" ? { name: OUR_COMPANY, phones: agent.phones } : await companyOf(account);
  const ag = await cdAgreementOf(account);
  // Econt wants the sender named exactly as the agreement's holder: same company written differently (case / quotes) -> its spelling
  const norm = (t: unknown) => String(t ?? "").toUpperCase().replace(/[„“"'»«]/g, "").replace(/\s+/g, " ").trim();
  if (account === "lorenzo-ricci" && ag.holder && norm(ag.holder) === norm(OUR_COMPANY)) client.name = ag.holder;
  return { client, agent, officeCode: String(row.econt_office_code).trim(), cdAgreement: ag.num, cdAgreementWhy: ag.why ?? null } as Sender & { cdAgreementWhy: string | null };
}

/** The account a label was made from (stored), else what its group says now. */
async function accountOfLabel(sb: SupabaseClient, o: LabelRow): Promise<EcontAccount> {
  if (o.econt_label_account) return accountOfDb(o.econt_label_account);
  const group = senderGroupOf(o);
  if (group === "chronobg") return "chronobg";
  return accountOfDb((await readSender(sb, group))?.econt_account);
}

// ── Helpers ─────────────────────────────────────────────────────────────────

const categoryMap = new Map(allProducts.map((p) => [p.slug, String((p as { category?: string }).category ?? "")]));
const categoryOf = (slug: string) => categoryMap.get(slug);
// the kind of piece for the label's contents text (lib/label-contents.ts): the subcategory (bracelet / necklace), else the category
const typeMap = new Map(allProducts.map((p) => { const x = p as { category?: string; subcategory?: string }; return [p.slug, String(x.subcategory || x.category || "")]; }));
const typeOf = (slug: string) => typeMap.get(slug);

const STALE_PENDING_MS = 5 * 60_000;

export type LabelRow = LabelOrder & {
  econt_shipment_number?: string | null;
  econt_label_pdf_url?: string | null;
  econt_label_status?: string | null;
  econt_label_error?: string | null;
  econt_label_created_at?: string | null;
  econt_label_account?: string | null;
  updated_at?: string | null;
};

async function readOrder(sb: SupabaseClient, id: number): Promise<LabelRow | null> {
  const { data } = await sb.from("orders").select("*").eq("id", id).maybeSingle();
  return (data as LabelRow) ?? null;
}

/** Resolve the receiver office: the code we have, or (CHRONOBG) the office text matched to Econt's list. */
async function resolveOffice(o: LabelRow): Promise<{ code: string | null; error?: string }> {
  // an office chosen from Econt's list (checkout picker / "Избери офис") is Econt's whatever the text says
  const picked = String(o.econt_office_code ?? "").trim();
  if (picked && isOfficeDelivery(o)) return { code: picked };
  const other = otherCourierIn(o);
  if (other) return { code: null, error: `${OTHER_COURIER_ERROR} (${other}): ${[o.city, o.address].filter(Boolean).join(", ") || "—"}. Избери офис на Еконт и натисни „Опитай пак“.` };
  if (!isOfficeDelivery(o)) return { code: null };
  const code = officeCodeOf(o);
  if (code) return { code };
  const list = await getOfficeList();
  if (!list) return { code: null, error: "Списъкът с офиси на Еконт не се зарежда. Опитай пак след минута." };
  const hit = matchOffice(o.city, o.address, list.offices, list.cities);
  return hit ? { code: hit } : { code: null, error: `Офисът не е разпознат: ${[o.city, o.address].filter(Boolean).join(", ") || "—"}` };
}

// ── Labels are made PER PARCEL (order_shipments, lib/shipments.ts, 01.12.2026) ──
// A mixed order has two parcels: each gets its own label, from its own sender (Коко / Деивид), with its own lines (weight) and its
// own cash-on-delivery amount. The per-order functions below (createEcontLabel / cancelEcontLabel) act on every parcel of the order.

/** The label as Econt sees ONE parcel: the order's receiver + this parcel's lines, amount and a reference that tells the boxes apart. */
function parcelView(o: LabelRow, s: ShipmentRow): LabelRow {
  // Lorenzo Ricci: the label's COD is the goods only (the receiver pays the delivery to Econt); CHRONOBG: the parcel's amount as before
  return { ...o, items: s.items as LabelRow["items"], cod_override: o.source_site === "chronobg" ? s.cod_amount : labelCodOf(s), receiver_pays: customerPaysFor(o, s), order_ref: s.mixed ? `${o.order_ref ?? o.id}-${s.ship_group === "partner" ? "Д" : "К"}` : o.order_ref };
}

async function setShipError(sb: SupabaseClient, id: number, text: string, from = "pending"): Promise<void> {
  await sb.from("order_shipments").update({ econt_label_status: "error", econt_label_error: text.slice(0, 900) }).eq("id", id).eq("econt_label_status", from);
}

export type LabelResult =
  | { ok: true; shipmentNumber: string; pdfUrl: string; already?: boolean }
  | { ok: false; error: string; skipped?: boolean };

/**
 * Create the Econt label of ONE parcel (validate, then create). Safe to call many times and from many places at once: the claim is
 * one conditional UPDATE of the parcel (none|error|cancelled -> pending while the ORDER is 'confirmed').
 * retryStale: "Създай отново" may take over a 'pending' that has been stuck for > 5 minutes.
 */
export const AUTO_LABEL_STALE = "Товарителницата не излезе автоматично: панелът се обнови точно тогава. Нов опит автоматично след 30 сек.";
/** The automatic retry 30 s later met an old build again (a deploy still going on): now it waits for a person. */
export const AUTO_LABEL_STALE_AGAIN = "Товарителницата не излезе автоматично: панелът се обнови точно тогава, и повторният опит след 30 сек също не мина. Натисни „Опитай пак“.";
/** Both texts above (and the one before 04.12.2026). */
export const isStaleAutoError = (t: string | null | undefined) => /^Товарителницата не излезе автоматично: панелът се обнови/.test(String(t ?? ""));

// ── "Приемът е временно преустановен" (owner, 04.12.2026): a new try every 2 h for 24 h, then a task for Деивид ──
export const SUSPENDED_TRIES = 13;   // the first + 12 more, 2 h apart = 24 h
export const SUSPENDED_EVERY_MS = 2 * 3_600_000;
const TRY_MARK = /\(опит (\d+) от \d+\)/;
export const suspendedTry = (t: string | null | undefined): number => { const m = String(t ?? "").match(TRY_MARK); return m && SUSPENDED.test(String(t)) ? Number(m[1]) : 0; };
/** The reason without the try counter (the owner's Telegram is not repeated for every new try). */
const reasonKey = (t: string | null | undefined) => String(t ?? "").replace(TRY_MARK, "").trim();

// A label is made only by the NEWEST build (owner, 02.12.2026): an old tab kept making labels with old code (we paid the delivery).
// opts.clientBuild = the build the browser page was loaded from (lib/build-version.ts); it must be this one too.
/** After the answer has gone: wait 30 s, then ask the newest build (the public URL, not this old deployment) to make the label. */
function scheduleStaleRetry(shipmentId: number): void {
  const secret = (process.env.CRON_SECRET ?? "").trim();
  if (!secret) return;   // the cron's sweep (every 30 min) still picks it up
  const run = async () => {
    await new Promise((r) => setTimeout(r, 30_000));
    await fetch(`${SITE_URL}/api/cron/econt-label-retry?shipment=${shipmentId}`, { headers: { Authorization: `Bearer ${secret}` }, cache: "no-store", signal: AbortSignal.timeout(60_000) })
      .catch((e) => console.warn("[econt-shipping] 30 s retry call failed:", e instanceof Error ? e.message : e));
  };
  try { after(run); } catch { void run(); }   // outside a request (a script): just run it
}

export async function createShipmentLabel(sb: SupabaseClient, shipmentId: number, opts: { retryStale?: boolean; clientBuild?: string | null; autoRetry?: boolean } = {}): Promise<LabelResult> {
  const stale = await staleBuildBlock(opts.clientBuild);
  if (stale) {
    // made by the server itself (on "Потвърди", a paid card, the e-mail link) from an old deployment: nobody sees the answer, so the
    // parcel says it in red with "Опитай пак" (the page reloads onto the new build by itself). A button press shows the message instead.
    if (opts.clientBuild == null) {
      // owner 04.12.2026: one automatic retry 30 s later, on the NEW build (the public URL), with nobody pressing anything
      const again = opts.autoRetry === true;
      await sb.from("order_shipments").update({ econt_label_status: "error", econt_label_error: again ? AUTO_LABEL_STALE_AGAIN : AUTO_LABEL_STALE })
        .eq("id", shipmentId).eq("status", "pending").in("econt_label_status", ["none", "error", "cancelled"]);
      if (!again) scheduleStaleRetry(shipmentId);
    }
    return { ok: false, error: stale, skipped: true };
  }
  const before = await readShipment(sb, shipmentId).catch(() => null);
  const r = await createShipmentLabelInner(sb, shipmentId, opts);
  // A real failure (not "already has one" / "being made" / "order not confirmed") -> Telegram to the owner, LIVE only (a demo test
  // never pings him), and only when the reason is new for this parcel (a second click on the same error does not repeat it).
  if (!r.ok && !r.skipped && labelMode() === "live" && reasonKey(before?.econt_label_error) !== reasonKey(r.error)) {
    await alertLabelProblem(sb, shipmentId, `Товарителницата не е създадена`, r.error);
  }
  return r;
}

const escHtml = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** One Telegram line about a parcel's label (owner only; never throws, never blocks). */
async function alertLabelProblem(sb: SupabaseClient, shipmentId: number, title: string, reason: string, now = false): Promise<void> {
  try {
    const s = await readShipment(sb, shipmentId);
    const o = s ? await readOrder(sb, s.order_id) : null;
    const ref = o?.order_ref ?? (s ? `#${s.order_id}` : `пратка ${shipmentId}`);
    const part = s?.mixed ? (s.ship_group === "partner" ? " (пратка Деивид)" : " (пратка Коко)") : "";
    const text = `⚠️ <b>${escHtml(title)}</b> · ${escHtml(ref)}${part}\n${escHtml(reason)}`;
    // owner 03.12.2026: a label that could not be made waits for the 09:00 / 18:00 summary; money / shipped-by-mistake goes at once
    if (!now) { await queueDigest(sb, `label:${shipmentId}`, text); return; }
    const r = await sendTelegram(text);
    if (!r.ok) console.warn("[econt-shipping] telegram:", r.error);
    // owner 11.12.2026: a COD label stopped because the money would not be paid out by bank -> also an e-mail (once per parcel per 6 h)
    if (reason.includes(NP_NOT_BANK) || title === NP_NOT_BANK) {
      const key = `_npstop:${shipmentId}`;
      const { data: seen } = await sb.from("health_status").select("checked_at").eq("key", key).maybeSingle();
      if (!seen || Date.now() - Date.parse(String((seen as { checked_at: string }).checked_at)) > 6 * 3_600_000) {
        await sb.from("health_status").upsert({ key, ok: false, title: NP_NOT_BANK, detail: reason.slice(0, 1000), checked_at: new Date().toISOString() }, { onConflict: "key" });
        await emailOwner(sb, `⚠ ${NP_NOT_BANK} · ${ref}${part}`, `<p><b>${escHtml(NP_NOT_BANK)}</b> · ${escHtml(ref)}${escHtml(part)}</p><p>${escHtml(reason)}</p><p>Пратката чака. Нищо не е тръгнало с изплащане в брой.</p>`);
      }
    }
  } catch (e) { console.warn("[econt-shipping] alert failed:", e instanceof Error ? e.message : e); }
}

async function createShipmentLabelInner(sb: SupabaseClient, shipmentId: number, opts: { retryStale?: boolean } = {}): Promise<LabelResult> {
  if (labelMode() === "off") return { ok: false, error: "Товарителниците от панела са изключени.", skipped: true };
  const s0 = await readShipment(sb, shipmentId);
  if (!s0) return { ok: false, error: "Пратката не е намерена." };
  const o = await readOrder(sb, s0.order_id);
  if (!o) return { ok: false, error: "Поръчката не е намерена." };
  if (s0.econt_shipment_number && s0.econt_label_status === "created") return { ok: true, shipmentNumber: s0.econt_shipment_number, pdfUrl: s0.econt_label_pdf_url ?? "", already: true };
  if (s0.status !== "pending") return { ok: false, error: `Пратката вече е ${s0.status === "cancelled" ? "отказана" : "изпратена"}: товарителница не се създава.`, skipped: true };
  const quiet = notForEcont(o);
  if (quiet) return { ok: false, error: quiet, skipped: true };
  const blocked = labelBlockReason(parcelView(o, s0));
  if (blocked) {
    // a confirmed order that cannot get a label (no phone, card money missing...): written on the parcel, red on the card, never silent
    await sb.from("order_shipments").update({ econt_label_status: "error", econt_label_error: blocked.slice(0, 900) })
      .eq("id", shipmentId).eq("status", "pending").in("econt_label_status", ["none", "error", "cancelled"]);
    return { ok: false, error: blocked };
  }

  // ONE label per parcel, also for a double click or two people at once (lib/label-claim.ts: one conditional UPDATE)
  const claim = await claimLabel(sb, shipmentId, { retryStale: opts.retryStale, staleMs: STALE_PENDING_MS });
  if (claim.kind === "error") return { ok: false, error: `База данни: ${claim.message}` };
  if (claim.kind === "already") return { ok: true, shipmentNumber: claim.number, pdfUrl: claim.pdf, already: true };
  if (claim.kind === "busy") return { ok: false, error: "Товарителницата в момента се създава (друг потребител или автоматично). Изчакай няколко секунди.", skipped: true };
  if (claim.kind === "changed") return { ok: false, error: "Пратката е променена междувременно. Презареди.", skipped: true };
  // the order itself must still be confirmed (re-read AFTER the claim: a cancel in between is caught here)
  const ord = await readOrder(sb, s0.order_id);
  if (!ord || ord.status !== "confirmed") { const t = labelBlockReason(ord ?? o) ?? "Поръчката не е потвърдена."; await setShipError(sb, shipmentId, t); return { ok: false, error: t, skipped: true }; }

  const mode = labelMode();
  try {
    // a MIXED cash-on-delivery order: who pays which parcel's delivery is decided with Econt's prices first (owner, 02.12.2026)
    let s1 = s0;
    let receiverPays: boolean | undefined;
    if (freeShippingOf(ord)) receiverPays = false;   // "Безплатна доставка": we pay every parcel of it (owner, 05.12.2026)
    else if (s0.mixed && ord.source_site !== "chronobg" && !hasCardMoney(ord)) {
      const d = await decideMixedPayer(sb, ord, s0);
      if (!d.ok) { await setShipError(sb, shipmentId, d.error); return { ok: false, error: d.error }; }
      s1 = (await readShipment(sb, shipmentId)) ?? s0;
      receiverPays = d.receiver === s0.ship_group;
    }
    const prep = await prepareLabel(sb, ord, s1, receiverPays);
    if (!prep.ok && prep.error.startsWith(NP_NOT_BANK) && labelMode() === "live") await alertLabelProblem(sb, shipmentId, NP_NOT_BANK, prep.error, true).catch(() => null);
    if (!prep.ok) { await setShipError(sb, shipmentId, prep.error); return { ok: false, error: prep.error, ...(prep.skipped ? { skipped: true } : {}) }; }
    const { built, account, parcel } = prep;
    // THE central check (rule 3): its facts are recomputed here from the order as it is now, never read off the label
    const fresh = splitOrder(ord as LabelRow & SplitOrder).find((p) => p.group === s1.ship_group);
    const payloadCtx: PayloadContext = {
      sourceSite: ord.source_site, account, expectedOffice: prep.expectedOffice, paidOnline: hasCardMoney(ord),
      expectedCod: hasCardMoney(ord) || !fresh ? 0 : labelCodOf({ cod_amount: fresh.cod, shipping_amount: fresh.shipping }),
      receiverPays: receiverPays ?? customerPaysFor(ord, s1),
      // our agreement as read for THIS account; CHRONOBG's number must never be on our label
      cdAgreement: account === "lorenzo-ricci" ? (await cdAgreementOf("lorenzo-ricci")).num : prep.cdAgreement,
      foreignAgreements: [process.env.CHRONOBG_ECONT_CD_AGREEMENT, process.env.PARTNER_ECONT_CD_AGREEMENT].map((x) => String(x ?? "").trim()).filter((x) => x && account === "lorenzo-ricci"),
    };
    const payloadStop = async (label: Record<string, unknown>): Promise<LabelResult | null> => {
      const bad = validateEcontPayload(label, payloadCtx);
      if (!bad.length) return null;
      const t = payloadProblemText(bad);
      await setShipError(sb, shipmentId, t);
      if (labelMode() === "live") await alertLabelProblem(sb, shipmentId, "Товарителница спряна от проверката преди Еконт", t, true).catch(() => null);
      return { ok: false, error: t };
    };
    { const stop = await payloadStop(built.label); if (stop) return stop; }
    // the cash-on-delivery amount is checked against the order as it is NOW, before anything goes to Econt
    const codBad = codMismatch(ord, s1, built.label);
    if (codBad) { await setShipError(sb, shipmentId, codBad); return { ok: false, error: codBad }; }

    type LabelAnswer = { label?: { shipmentNumber?: string | null; pdfURL?: string | null } };
    // door delivery: the address shapes one by one until Econt accepts one (validate creates nothing); a bad e-mail is dropped
    let checked: LabelAnswer;
    try {
      const ok = await firstAccepted<LabelAnswer>(account, prep.variants, "validate");
      checked = ok.answer;
      built.label = ok.label;
    } catch (e) {
      if (e instanceof EcontCallError && SUSPENDED.test(e.message)) {
        const t = await suspendedText(ord, prep, s0.econt_label_error, e.message);
        await setShipError(sb, shipmentId, t);
        return { ok: false, error: t };
      }
      throw e;
    }
    // "Преглед" и "Тест": Econt must not have dropped them (Еконтомат), and the label we send must carry them
    const pregled = pregledProblem(built.label, ord.source_site) ?? pregledIgnored(checked, built.label, ord.source_site, hasCardMoney(ord));
    if (pregled) { await setShipError(sb, shipmentId, pregled); return { ok: false, error: pregled }; }
    // who pays the delivery: COD -> the receiver, card -> us (econt-shipping-core.ts payerProblem)
    const payer = payerProblem(checked, ord.source_site, codAmountOf(parcel), parcel.receiver_pays !== false);
    if (payer) {
      await setShipError(sb, shipmentId, payer);
      if (labelMode() === "live") await alertLabelProblem(sb, shipmentId, "Еконт: грешен платец на доставката", payer, true).catch(() => null);
      return { ok: false, error: payer };
    }
    let made: LabelAnswer;
    // the very last check before a real label: never one without Преглед / Тест (owner, 04.12.2026), and the whole central check again
    // on the EXACT label that goes (the address shape / e-mail may have changed it since)
    { const stop = pregledProblem(built.label, ord.source_site); if (stop) { await setShipError(sb, shipmentId, stop); return { ok: false, error: stop }; } }
    { const stop = await payloadStop(built.label); if (stop) return stop; }
    try {
      made = await econtCall<LabelAnswer>(account, "Shipments/LabelService.createLabel", { label: built.label, mode: "create" });
    } catch (e) {
      if (e instanceof EcontCallError && e.ambiguous) {
        // Econt may have made it without us hearing back. The parcel STAYS 'pending' (never 'error'), so no click, retry or bulk
        // button can make a second one; only "Създай отново" after 5 minutes may, and the text says to look in Econt first.
        const t = `Еконт не отговори при създаването: товарителницата може вече да е създадена. Провери в Еконт (по номер ${parcel.order_ref ?? ord.id}) и чак тогава, след 5 минути, „Създай отново“.`;
        await sb.from("order_shipments").update({ econt_label_error: t }).eq("id", shipmentId).eq("econt_label_status", "pending");
        if (labelMode() === "live") await alertLabelProblem(sb, shipmentId, "Еконт не отговори при създаване на товарителница", t);
        return { ok: false, error: t, skipped: true };
      }
      throw e;
    }
    const num = String(made.label?.shipmentNumber ?? "").trim();
    const pdf = String(made.label?.pdfURL ?? "").trim();
    if (!num) { const t = "Еконт не върна номер на товарителница."; await setShipError(sb, shipmentId, t); return { ok: false, error: t }; }
    // Econt made it but dropped Преглед / Тест: annulled at once, never printed
    { const dropped = pregledIgnored(made, built.label, ord.source_site, hasCardMoney(ord)); if (dropped) { await deleteInEcont(account, num).catch(() => null); await setShipError(sb, shipmentId, `${dropped} (${num} е анулирана.)`); return { ok: false, error: dropped }; } }

    let saved = false;
    for (let i = 0; i < 3 && !saved; i++) {
      const { data, error } = await sb.from("order_shipments")
        // a DEMO label is marked as such: it can never make a parcel 'shipped' (promote + hand-over skip it)
        .update({ econt_label_status: "created", econt_shipment_number: num, econt_label_pdf_url: pdf || null, econt_label_created_at: new Date().toISOString(), econt_label_error: null, econt_label_account: mode === "demo" ? "demo" : dbOfAccount(account) })
        .eq("id", shipmentId).eq("econt_label_status", "pending").select("id");
      saved = !error && !!data?.length;
      if (!saved && i < 2) await new Promise((r) => setTimeout(r, 400));
    }
    if (!saved) {
      await deleteInEcont(account, num).catch(() => null);
      const t = `Товарителница ${num} беше създадена, но не се записа в базата и беше анулирана. Опитай пак.`;
      await setShipError(sb, shipmentId, t);
      return { ok: false, error: t };
    }
    const after = await readOrder(sb, s0.order_id);
    if (after && after.status !== "confirmed" && after.status !== "shipped") {
      await cancelShipmentLabel(sb, shipmentId);
      return { ok: false, error: `Поръчката беше отказана, докато се създаваше товарителницата: ${num} е анулирана.` };
    }
    return { ok: true, shipmentNumber: num, pdfUrl: pdf };
  } catch (e) {
    const t = e instanceof EcontCallError ? e.message : `Неочаквана грешка: ${e instanceof Error ? e.message : String(e)}`;
    await setShipError(sb, shipmentId, t);
    return { ok: false, error: t };
  }
}

type Prepared =
  | { ok: true; built: { label: Record<string, unknown> }; variants: Record<string, unknown>[]; account: EcontAccount; parcel: LabelRow; senderOffice: string; expectedOffice: string; cdAgreement: string | null; place: CityPick | null }
  | { ok: false; error: string; skipped?: boolean };

/** Door delivery: the place and the address shapes from Econt's own lists, best first. null = office delivery / lists not loaded. */
async function resolveDoorAddress(o: LabelRow): Promise<{ place: CityPick; options: ResolvedAddress[] } | null> {
  if (isOfficeDelivery(o)) return null;
  const cities = await getEcontCities();
  if (!cities?.length) return null;
  const place = resolveCity(o, cities);
  if (!place.city) {
    // a place Econt does not serve now: sent by its name; Econt's answer says why ("Приемът е временно преустановен")
    if (!place.name) return null;
    const p = parseAddress(o.address, place.name);
    const shapes = addressShapes(p, [], [], place.name);
    // with the typed post code first (several villages share a name), then the name alone (a wrong post code is refused)
    const forms = [...(place.post ? [{ name: place.name, postCode: place.post }] : []), { name: place.name }];
    return { place, options: forms.flatMap((city) => shapes.map((shape) => ({ city, shape }))) };
  }
  const { streets, quarters } = await getPlaceNames(place.city.i);
  const p = parseAddress(o.address, place.city.n);
  const id = place.city.i;
  return { place, options: addressShapes(p, streets, quarters, place.city.n).map((shape) => ({ city: { id }, shape })) };
}

// (no parameter properties: Node's type stripping, used by the tests, cannot read them)
class Accepted<T> {
  readonly answer: T; readonly label: Record<string, unknown>;
  constructor(answer: T, label: Record<string, unknown>) { this.answer = answer; this.label = label; }
}

/**
 * Ask Econt about each variant of the label in turn and return the first it accepts. Only an ADDRESS error moves on to the next
 * variant; "Невалиден e-mail" drops the e-mail and asks again; anything else (phone, sender, suspended...) stops at once.
 * All refused = the error of the BEST variant (the first).
 */
async function firstAccepted<T>(account: EcontAccount, variants: Record<string, unknown>[], mode: "validate" | "calculate"): Promise<Accepted<T>> {
  let first: unknown = null;
  let dropEmail = false;
  for (let i = 0; i < variants.length; i++) {
    let label = variants[i];
    if (dropEmail) label = withoutEmail(label);
    for (let k = 0; k < 2; k++) {
      try {
        return new Accepted(await econtCall<T>(account, "Shipments/LabelService.createLabel", { label, mode }), label);
      } catch (e) {
        if (!(e instanceof EcontCallError) || e.ambiguous) throw e;
        if (k === 0 && !dropEmail && BAD_EMAIL.test(e.message) && hasEmail(label)) { dropEmail = true; label = withoutEmail(label); continue; }
        if (SUSPENDED.test(e.message) || !ADDRESS_ERROR.test(e.message)) throw e;
        first ??= e;
        break;
      }
    }
  }
  throw first ?? new EcontCallError("Еконт не прие адреса.");
}
const hasEmail = (l: Record<string, unknown>) => !!(l.receiverClient as { email?: string } | undefined)?.email;
function withoutEmail(l: Record<string, unknown>): Record<string, unknown> {
  const rc = { ...(l.receiverClient as Record<string, unknown>) };
  delete rc.email;
  return { ...l, receiverClient: rc };
}

/**
 * "Приемът е временно преустановен": WHAT Econt has stopped, in words, and the try counter. Econt's answer names nothing, so we look:
 * the sender's office still in Econt's office list? the receiver's place among the places Econt serves? an office there?
 */
async function suspendedText(ord: LabelRow, prep: Extract<Prepared, { ok: true }>, prevError: string | null | undefined, econtMsg: string): Promise<string> {
  const list = await getOfficeList().catch(() => null);
  const codes = new Set((list?.offices ?? []).map((x) => x.c));
  const what: string[] = [];
  if (list && !codes.has(prep.senderOffice)) what.push(`офисът на подателя (${prep.senderOffice}) не приема пратки`);
  if (isOfficeDelivery(ord)) {
    const code = String((prep.built.label as { receiverOfficeCode?: string }).receiverOfficeCode ?? "");
    if (list && code && !codes.has(code)) what.push(`офисът на получателя (${code}) не приема пратки`);
  } else if (prep.place && !prep.place.city) {
    const name = prep.place.name;
    const here = (list?.offices ?? []).filter((x) => { const c = list!.cities.find((k) => k.i === x.i); return c && normPlace(c.n) === normPlace(name); });
    what.push(`Еконт временно не приема пратки за ${name} (мястото не е сред обслужваните от Еконт сега)${here.length ? `; там има офис: ${here.map((x) => x.n).join(", ")}` : `; там няма офис на Еконт`}`);
  } else if (prep.place?.city) {
    what.push(`Еконт не казва какво точно (подателят ${prep.senderOffice} и ${prep.place.city.n} са в списъците му): вероятно доставката до адрес там`);
  }
  if (!what.length) what.push("Еконт не уточнява какво");
  const n = suspendedTry(prevError) + 1;
  const head = `${econtMsg.replace(/\.\s*$/, "")}: ${what.join("; ")}.`;
  return n >= SUSPENDED_TRIES
    ? `${head} ${SUSPENDED_GAVE_UP}: звънни на клиента да избере офис на Еконт.`
    : `${head} Нов опит автоматично на всеки 2 ч за 24 ч (опит ${n} от ${SUSPENDED_TRIES}).`;
}

/** The createLabel body of ONE parcel: its sender (group row + account), the receiver's office, the built label. Calls no label service. */
async function prepareLabel(sb: SupabaseClient, ord: LabelRow, s: ShipmentRow, receiverPays?: boolean): Promise<Prepared> {
  const view = parcelView(ord, s);
  const parcel = receiverPays === undefined ? view : { ...view, receiver_pays: receiverPays };
  const group = senderGroupOfShipment(ord, s.ship_group);
  const row = await readSender(sb, group);
  const problem = senderProblem(group, row);
  if (problem || !row) {
    const t = problem ?? NO_SENDER;
    // CHRONOBG has no office / sender yet (owner, 02.12.2026): only a warning on the card - no Econt call, no Telegram
    if (group === "chronobg") return { ok: false, error: `CHRONOBG: ${t} Товарителница не се прави, докато не попълниш групата CHRONOBG в „⚙ Подател по групи“.`, skipped: true };
    return { ok: false, error: t };
  }
  const account = accountOfDb(row.econt_account);
  const office = await resolveOffice(parcel);
  if (office.error) return { ok: false, error: office.error };
  const sender = await senderOf(row, account);
  if (group === "chronobg") {
    // nothing of Lorenzo Ricci on a CHRONOBG label (company, office, Коко's / Деивид's name or phone)
    const leak = chronobgSenderLeak(sender, [await readSender(sb, "main"), await readSender(sb, "womens_jewelry")]);
    if (leak) return { ok: false, error: leak };
  }
  // owner 04.12.2026: no Lorenzo Ricci COD label without our bank-payout agreement (else Econt pays the money out in cash)
  if (ord.source_site !== "chronobg" && codAmountOf(parcel) > 0 && !String(sender.cdAgreement ?? "").trim()) {
    const why = (sender as Sender & { cdAgreementWhy?: string | null }).cdAgreementWhy;
    return { ok: false, error: `${NP_NOT_BANK}: няма банков шаблон за изплащане на наложения платеж${why ? ` (${why})` : ""}. Товарителница не е създадена: Еконт би изплатил парите в брой. Кажи на Давид.` };
  }
  const door = await resolveDoorAddress(parcel);
  const built = buildLabel(parcel, sender, categoryOf, office.code, door?.options[0] ?? null, typeOf);
  if ("error" in built) return { ok: false, error: built.error };
  const variants = [built.label];
  for (const a of door?.options.slice(1) ?? []) {
    const b = buildLabel(parcel, sender, categoryOf, office.code, a, typeOf);
    if (!("error" in b)) variants.push(b.label);
  }
  // the text as it was typed (no post code) stays the very last try
  if (door) { const raw = buildLabel(parcel, sender, categoryOf, office.code, null, typeOf); if (!("error" in raw)) variants.push(raw.label); }
  return { ok: true, built, variants, account, parcel, senderOffice: sender.officeCode, expectedOffice: String(row.econt_office_code ?? "").trim(), cdAgreement: sender.cdAgreement ?? null, place: door?.place ?? null };
}

/** A parcel whose label exists / that has moved: its side of the "who pays the delivery" decision is final. */
const payerFixed = (r: ShipmentRow) => r.status !== "pending" || r.econt_label_status === "created" || !!r.tracking_number || !!r.handed_over_at;
const eur2 = (n: number) => `€${n.toFixed(2)}`;

/**
 * MIXED cash-on-delivery order (owner, 02.12.2026): the customer pays the delivery ONCE. Econt prices both parcels ("calculate":
 * creates nothing) as if the receiver paid; the MORE expensive one is the receiver's (it carries the order's fee in order_shipments:
 * shipping_amount = fee, cod_amount = goods + fee), the cheaper one is ours (0 / goods). A tie = Коко's. When the other parcel already
 * has a label or has left, its side is final and this one takes the other side. Deterministic, so two people at once agree.
 * The labels' COD stays the goods of each parcel either way. A history row says the prices and the choice when it changes.
 */
export async function decideMixedPayer(sb: SupabaseClient, ord: LabelRow, s: ShipmentRow): Promise<{ ok: true; receiver: ShipGroupKey } | { ok: false; error: string }> {
  const rows = ((await readShipments(sb, [ord.id])).get(ord.id) ?? []).filter((r) => r.status !== "cancelled");
  const other = rows.find((r) => r.ship_group !== s.ship_group);
  if (!other) return { ok: true, receiver: s.ship_group };
  // parcels split by hand (before 01.12) or gone stale: not touched here (codMismatch refuses a stale one with its own reason)
  const fresh = splitOrder(ord as LabelRow & SplitOrder);
  const goodsOk = rows.every((r) => { const f = fresh.find((p) => p.group === r.ship_group); return !!f && Math.round(labelCodOf(r) * 100) === Math.round(labelCodOf({ cod_amount: f.cod, shipping_amount: f.shipping }) * 100); });
  if (!goodsOk) return { ok: true, receiver: customerPaysDelivery(s) ? s.ship_group : other.ship_group };
  const fee = Math.round(Math.min(Number(ord.total) || 0, Number((ord as { shipping_cost?: unknown }).shipping_cost) || 0) * 100) / 100;
  let receiver: ShipGroupKey;
  let why: string;
  if (payerFixed(other)) {
    // with a delivery fee the stored parcel says who pays; a €0 fee (free-shipping orders before 01.12.2026) leaves no mark: the parcel
    // already out is taken as the customer's (COD labels since 54521ea: receiver pays), so this one is ours
    receiver = fee > 0 ? (customerPaysDelivery(other) ? other.ship_group : s.ship_group) : other.ship_group;
    why = `другата пратка вече е с товарителница/тръгнала (${receiver === other.ship_group ? "клиентът плаща нея" : "нея я плащаме ние"})`;
  } else {
    const price: Partial<Record<ShipGroupKey, number>> = {};
    for (const r of [s, other]) {
      // priced as the receiver's parcel, whoever it turns out to be (same weight, offices and COD as its label)
      const prep = await prepareLabel(sb, ord, { ...r, cod_amount: labelCodOf(r), shipping_amount: 0 });
      if (!prep.ok) return { ok: false, error: `Смесена поръчка: цената на ${r.ship_group === s.ship_group ? "тази" : "другата"} пратка (${SHIP_GROUP_LABEL[r.ship_group]}) не може да се изчисли: ${prep.error}` };
      const variants = prep.variants.map((v) => {
        const label = { ...v };
        if (Number((label.services as { cdAmount?: number } | undefined)?.cdAmount ?? 0) > 0) label.paymentReceiverMethod = RECEIVER_PAYS_COD;
        return label;
      });
      let ans: { label?: { totalPrice?: number | null } };
      try { ans = (await firstAccepted<{ label?: { totalPrice?: number | null } }>(prep.account, variants, "calculate")).answer; }
      catch (e) { return { ok: false, error: `Смесена поръчка: цената на пратката на ${SHIP_GROUP_LABEL[r.ship_group]} не може да се изчисли: ${e instanceof Error ? e.message : String(e)}` }; }
      const p = Number(ans.label?.totalPrice);
      if (!Number.isFinite(p) || p <= 0) return { ok: false, error: `Смесена поръчка: Еконт не върна цена за пратката на ${SHIP_GROUP_LABEL[r.ship_group]}. Опитай пак.` };
      price[r.ship_group] = p;
    }
    receiver = receiverGroupOf(price);
    why = `Еконт: Коко ${eur2(price.fulfillment ?? 0)}, Деивид ${eur2(price.partner ?? 0)}`;
  }
  let moved = false;
  for (const r of rows) {
    const shipping = r.ship_group === receiver ? fee : 0;
    const cod = Math.round((labelCodOf(r) + shipping) * 100) / 100;
    if (Math.round(r.shipping_amount * 100) === Math.round(shipping * 100) && Math.round(r.cod_amount * 100) === Math.round(cod * 100)) continue;
    if (r.id !== s.id && payerFixed(r)) continue;   // never rewrite a parcel that has left / has its label
    const q = sb.from("order_shipments").update({ shipping_amount: shipping, cod_amount: cod }).eq("id", r.id).eq("status", "pending");
    const { error } = r.id === s.id ? await q : await q.neq("econt_label_status", "created");
    if (error) return { ok: false, error: `База данни: ${error.message}` };
    moved = true;
  }
  if (moved) {
    const { count } = await sb.from("order_status_log").select("order_id", { count: "exact", head: true }).eq("order_id", ord.id);
    const who = receiver === "partner" ? "Деивид" : "Коко";
    const { error } = await sb.from("order_status_log").insert({
      order_id: ord.id, old_status: "доставка · смесена",
      new_status: `клиентът плаща доставката на пратката на ${who}, другата е за наша сметка (${why})`,
      changed_by: null, changed_by_email: null, change_number: (count ?? 0) + 1,
    });
    if (error) console.error("[econt-shipping] payer log", ord.id, error.message);
  }
  return { ok: true, receiver };
}

/** Every parcel of the order (the auto-label on "потвърдена", the bulk button). ok = every parcel has its label. */
export async function createEcontLabel(sb: SupabaseClient, orderId: number, opts: { retryStale?: boolean; clientBuild?: string | null } = {}): Promise<LabelResult> {
  if (labelMode() === "off") return { ok: false, error: "Товарителниците от панела са изключени.", skipped: true };
  const o = await readOrder(sb, orderId);
  if (!o) return { ok: false, error: "Поръчката не е намерена." };
  const quiet = notForEcont(o);
  if (quiet) return { ok: false, error: quiet, skipped: true };
  const parts = (await ensureShipments(sb, o)).filter((s) => s.status === "pending");
  if (!parts.length) return { ok: false, error: "Няма пратка за създаване.", skipped: true };
  const res = [];
  for (const s of parts) res.push(await createShipmentLabel(sb, s.id, opts));
  const bad = res.find((r) => !r.ok) as Extract<LabelResult, { ok: false }> | undefined;
  if (bad) return parts.length > 1 ? { ...bad, error: `${bad.error}${res.some((r) => r.ok) ? " (другата пратка е създадена)" : ""}` } : bad;
  const okRes = res as Extract<LabelResult, { ok: true }>[];
  return { ok: true, shipmentNumber: okRes.map((r) => r.shipmentNumber).join(" + "), pdfUrl: okRes[0].pdfUrl, already: okRes.every((r) => r.already) };
}

// ── Cancel ──────────────────────────────────────────────────────────────────

async function deleteInEcont(account: EcontAccount, num: string): Promise<{ ok: boolean; error?: string; gone?: boolean }> {
  const data = await econtCall<{ results?: Array<{ shipmentNum?: string; error?: { message?: string } | null }> }>(
    account, "Shipments/LabelService.deleteLabels", { shipmentNumbers: [num] });
  const r = data.results?.find((x) => String(x.shipmentNum) === num) ?? data.results?.[0];
  if (!r) return { ok: false, error: "Еконт не потвърди анулирането." };
  if (!r.error) return { ok: true };
  const msg = String(r.error.message ?? "");
  if (/не е открита|not found/i.test(msg)) return { ok: true, gone: true };   // already deleted
  return { ok: false, error: econtErrorText(r.error) };
}

/** Accepted by Econt already (sendTime set) = it is on its way; a label can no longer be deleted. */
async function acceptedByEcont(account: EcontAccount, num: string): Promise<boolean | null> {
  const mode = labelMode();
  if (mode === "off") return null;
  if (mode === "live") {
    const m = await getRawStatuses([num], account === "partner" ? null : account).catch(() => null);
    return m ? m.get(num)?.sendTime != null : null;
  }
  const data = await econtCall<{ shipmentStatuses?: Array<{ status?: { sendTime?: number | null } | null }> }>(
    account, "Shipments/ShipmentService.getShipmentStatuses", { shipmentNumbers: [num] }).catch(() => null);
  return data ? data.shipmentStatuses?.[0]?.status?.sendTime != null : null;
}

export type CancelResult = { ok: boolean; message: string; state: "cancelled" | "none" | "accepted" | "error" };

/** The account a parcel's label was made from ('demo' = Econt demo: only cancellable in demo mode, never shipped). */
async function accountOfShipment(sb: SupabaseClient, o: LabelRow, s: ShipmentRow): Promise<EcontAccount> {
  if (s.econt_label_account) return accountOfDb(s.econt_label_account === "demo" ? "lr" : s.econt_label_account);
  const group = senderGroupOfShipment(o, s.ship_group);
  if (group === "chronobg") return "chronobg";
  return accountOfDb((await readSender(sb, group))?.econt_account);
}

/** Delete ONE parcel's label in Econt (only while Econt has not taken it) and mark it 'cancelled'. */
export async function cancelShipmentLabel(sb: SupabaseClient, shipmentId: number): Promise<CancelResult> {
  const s = await readShipment(sb, shipmentId);
  if (!s || !s.econt_shipment_number || s.econt_label_status !== "created") return { ok: true, message: "", state: "none" };
  const num = s.econt_shipment_number;
  if (labelMode() === "off") return { ok: false, message: `Пратката има товарителница ${num}: анулирай я ръчно в Еконт.`, state: "error" };
  if (s.econt_label_account === "demo" && labelMode() !== "demo") {
    // a demo label never reached the real Econt: just drop it
    await sb.from("order_shipments").update({ econt_label_status: "cancelled", econt_label_error: null }).eq("id", shipmentId).eq("econt_label_status", "created");
    return { ok: true, message: `Демо товарителница ${num} е махната.`, state: "cancelled" };
  }
  const o = await readOrder(sb, s.order_id);
  const account = await accountOfShipment(sb, o ?? ({ id: s.order_id } as LabelRow), s);
  try {
    const accepted = await acceptedByEcont(account, num);
    if (accepted) {
      const t = `⚠ Товарителница ${num} НЕ е анулирана: Еконт вече е приел пратката. Обади се на Еконт да я спрат.`;
      await sb.from("order_shipments").update({ econt_label_error: t }).eq("id", shipmentId);
      if (labelMode() === "live") await alertLabelProblem(sb, shipmentId, "Отказана поръчка, но пратката е тръгнала", t, true);
      return { ok: false, message: t, state: "accepted" };
    }
    const del = await deleteInEcont(account, num);
    if (!del.ok) {
      const t = `⚠ Товарителница ${num} НЕ е анулирана в Еконт (${del.error}). Анулирай я ръчно в Еконт.`;
      await sb.from("order_shipments").update({ econt_label_error: t }).eq("id", shipmentId);
      return { ok: false, message: t, state: "error" };
    }
    await sb.from("order_shipments").update({ econt_label_status: "cancelled", econt_label_error: null }).eq("id", shipmentId).eq("econt_label_status", "created");
    return { ok: true, message: `Товарителница ${num} е анулирана в Еконт.`, state: "cancelled" };
  } catch (e) {
    const t = `⚠ Товарителница ${num} НЕ е анулирана в Еконт (${e instanceof Error ? e.message : String(e)}). Анулирай я ръчно в Еконт.`;
    await sb.from("order_shipments").update({ econt_label_error: t }).eq("id", shipmentId);
    return { ok: false, message: t, state: "error" };
  }
}

/** Has Econt accepted this parcel's label (it is on its way)? null = cannot tell (labels off, Econt not answering). A demo label
 *  outside demo mode never reached the real Econt: false. Read-only ("✎ Редактирай данни", lib/order-edit.ts). */
export async function shipmentAcceptedByEcont(sb: SupabaseClient, s: ShipmentRow): Promise<boolean | null> {
  if (!s.econt_shipment_number || s.econt_label_status !== "created") return false;
  if (s.econt_label_account === "demo" && labelMode() !== "demo") return false;
  const o = await readOrder(sb, s.order_id);
  const account = await accountOfShipment(sb, o ?? ({ id: s.order_id } as LabelRow), s);
  return acceptedByEcont(account, s.econt_shipment_number).catch(() => null);
}

/** Every parcel label of the order (the order was cancelled). */
export async function cancelEcontLabel(sb: SupabaseClient, orderId: number): Promise<CancelResult> {
  const parts = ((await readShipments(sb, [orderId])).get(orderId) ?? []).filter((s) => s.econt_label_status === "created");
  if (!parts.length) return { ok: true, message: "", state: "none" };
  const res: CancelResult[] = [];
  for (const s of parts) res.push(await cancelShipmentLabel(sb, s.id));
  const bad = res.find((r) => !r.ok);
  return bad ?? { ok: true, message: res.map((r) => r.message).filter(Boolean).join(" "), state: "cancelled" };
}

/**
 * A card order the Stripe webhook / sweep just made 'confirmed' (no button is pressed for it): its label(s) are made like after
 * "Потвърди" - same claim per parcel, cash on delivery 0, same Telegram on a problem. Never throws.
 */
export async function autoLabelPaidOrder(sb: SupabaseClient, orderId: number): Promise<void> {
  if (labelMode() === "off") return;
  const r = await createEcontLabel(sb, orderId).catch((e) => ({ ok: false as const, error: String(e) }));
  if (!r.ok) console.warn("[econt-shipping] auto label (paid card)", orderId, r.error);
}

/** The order was cancelled OUTSIDE the panel (Stripe refund webhook): its parcels still to send are cancelled and their labels annulled. */
export async function cancelOrderParcels(sb: SupabaseClient, orderId: number): Promise<CancelResult> {
  const { error } = await sb.from("order_shipments").update({ status: "cancelled" }).eq("order_id", orderId).eq("status", "pending");
  if (error && !/order_shipments/.test(error.message)) console.error("[econt-shipping] parcels cancel:", error.message);
  return cancelEcontLabel(sb, orderId);
}

// ── Label accepted by Econt -> parcel shipped (the cron and the "check" button) ──

/** A parcel whose LIVE label Econt has physically accepted becomes 'shipped'; the order follows once every parcel is out. */
export async function promoteAcceptedLabels(sb: SupabaseClient): Promise<number> {
  if (labelMode() !== "live") return 0;   // demo labels never ship anything
  const { data, error } = await sb.from("order_shipments").select("*").eq("status", "pending").eq("econt_label_status", "created").not("econt_shipment_number", "is", null);
  if (error || !data?.length) return 0;
  let n = 0;
  for (const raw of data as ShipmentRow[]) {
    if (raw.econt_label_account === "demo") continue;
    const o = await readOrder(sb, raw.order_id);
    if (!o || o.status !== "confirmed") continue;
    const num = String(raw.econt_shipment_number);
    if (await acceptedByEcont(await accountOfShipment(sb, o, raw), num)) {
      const { data: up } = await sb.from("order_shipments").update({ tracking_number: num, status: "shipped", shipped_at: new Date().toISOString() })
        .eq("id", raw.id).eq("status", "pending").select("id");
      if (up?.length) { n++; await syncOrderFromShipments(sb, raw.order_id); }
    }
  }
  return n;
}

// ── Today's labels: one PDF ─────────────────────────────────────────────────

/** Today's parcel labels, as rows mergeLabelPdfs reads (econt_label_pdf_url; order_ref = the box reference; id = the ORDER id). */
export async function todaysLabels(sb: SupabaseClient): Promise<(LabelRow & { shipment_id: number; ship_group: string })[]> {
  const today = sofiaDay();
  const from = sofiaMidnight(today).toISOString();
  const to = sofiaMidnight(shiftDay(today, 1)).toISOString();
  const { data } = await sb.from("order_shipments").select("*").eq("econt_label_status", "created")
    .gte("econt_label_created_at", from).lt("econt_label_created_at", to).order("econt_label_created_at", { ascending: true });
  const rows = (data ?? []) as ShipmentRow[];
  if (!rows.length) return [];
  const { data: ords } = await sb.from("orders").select("*").in("id", [...new Set(rows.map((r) => r.order_id))]);
  const byId = new Map(((ords ?? []) as LabelRow[]).map((o) => [o.id, o]));
  return rows.flatMap((s) => {
    const o = byId.get(s.order_id);
    // a cancelled parcel / order is never printed, even when its label could not be annulled in Econt (accepted / Econt error)
    if (s.status === "cancelled" || o?.status === "cancelled") return [];
    // an order back in "За обаждане" with its label (the 07.12 auto-released ones): not printed until "Потвърди" (audit 07.12.2026)
    if (o?.status === "new") return [];
    return o ? [{ ...parcelView(o, s), econt_label_pdf_url: s.econt_label_pdf_url, econt_shipment_number: s.econt_shipment_number, shipment_id: s.id, ship_group: s.ship_group }] : [];
  });
}

/** Fetch each label PDF and merge them into one. Returns the merged bytes and the orders whose PDF could not be read. */
export async function mergeLabelPdfs(rows: LabelRow[]): Promise<{ pdf: Uint8Array | null; failed: LabelRow[]; reasons: string[] }> {
  const { PDFDocument } = await import("pdf-lib");
  const out = await PDFDocument.create();
  const failed: LabelRow[] = [];
  const reasons: string[] = [];   // one per failed row: why (Econt's HTTP status, not a PDF, time-out, a PDF pdf-lib cannot read)
  // Econt answers ~1-2 s per label: fetched 6 at a time (02.12.2026: 7 labels one by one took ~9 s and "Принтирай" ran out of
  // time on Vercel), then added in the list's order.
  const why: string[] = new Array(rows.length).fill("");
  const fetchOne = async (o: LabelRow, i: number): Promise<Uint8Array | null> => {
    if (!o.econt_label_pdf_url) { why[i] = "няма линк към етикета"; return null; }
    // Econt's own link is http://; the same file over https (one retry after a short pause: Econt sometimes answers late)
    const url = o.econt_label_pdf_url.replace(/^http:\/\//, "https://");
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const r = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
        const buf = new Uint8Array(await r.arrayBuffer());
        if (r.ok && String.fromCharCode(...buf.slice(0, 4)) === "%PDF") return buf;
        why[i] = r.ok ? `Еконт не върна PDF (${(r.headers.get("content-type") ?? "?").split(";")[0]}, ${buf.length} B)` : `Еконт отговори HTTP ${r.status}`;
      } catch (e) {
        why[i] = e instanceof Error && /abort|timeout/i.test(e.name + e.message) ? "Еконт не отговори за 20 s" : `няма връзка с Еконт (${e instanceof Error ? e.message : e})`;
      }
      if (attempt === 0) await new Promise((res) => setTimeout(res, 800));
    }
    return null;
  };
  const bufs: (Uint8Array | null)[] = new Array(rows.length).fill(null);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(6, rows.length) }, async () => {
    while (next < rows.length) { const i = next++; bufs[i] = await fetchOne(rows[i], i); }
  }));
  for (let i = 0; i < rows.length; i++) {
    try {
      if (!bufs[i]) throw new Error(why[i] || "не е PDF");
      const src = await PDFDocument.load(bufs[i]!, { ignoreEncryption: true });
      for (const p of await out.copyPages(src, src.getPageIndices())) out.addPage(p);
    } catch (e) {
      failed.push(rows[i]);
      reasons.push(why[i] || `PDF-ът не може да се прочете (${e instanceof Error ? e.message.slice(0, 120) : e})`);
    }
  }
  return { pdf: out.getPageCount() ? await out.save() : null, failed, reasons };
}

// ── A waybill typed in by hand (owner, 02.12.2026) ──────────────────────────
// When the panel cannot make the label (red on the parcel), the person makes it in Econt's app / site and types its number in.
// READ-ONLY here: the number is looked up in the REAL Econt (whatever ECONT_LABELS_MODE says: the app makes real labels), in the
// parcel's own account first, then in our other accounts. getMyAWB (sender side) gives the cash-on-delivery amount and the receiver;
// a number Econt knows but not as ours (getShipmentStatuses only) comes back with the amount UNKNOWN: the caller must not trust it.

export type WaybillLookup =
  | { found: false; message: string }
  | { found: true; number: string; account: EcontAccount; cod: number | null; receiverName: string | null; receiverPhone: string | null; status: string | null };

async function econtLiveCall<T>(account: EcontAccount, path: string, body: unknown): Promise<T | null> {
  const auth = authFor(account, "live");
  if (!auth.available) return null;
  try {
    const r = await fetch(`${BASES.live}/${path}.json`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: auth.header }, body: JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(25_000),
    });
    const d = (await r.json().catch(() => null)) as { type?: string } | null;
    if (!r.ok || !d || (typeof d.type === "string" && /^Ex/.test(d.type))) return null;
    return d as T;
  } catch { return null; }
}

const numOrNull = (v: unknown): number | null => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 100) / 100);
const strOrNull = (v: unknown): string | null => (v == null || String(v).trim() === "" ? null : String(v).trim());

export async function lookupWaybill(sb: SupabaseClient, shipmentId: number, typed: string): Promise<WaybillLookup> {
  const n = String(typed ?? "").replace(/\D/g, "");
  if (!/^\d{10,14}$/.test(n)) return { found: false, message: "Номерът на товарителницата е от 10 до 14 цифри. Провери го." };
  const s = await readShipment(sb, shipmentId);
  if (!s) return { found: false, message: "Пратката не е намерена." };
  const o = await readOrder(sb, s.order_id);
  if (!o) return { found: false, message: "Поръчката не е намерена." };
  const first = await accountOfShipment(sb, o, s).catch(() => "lorenzo-ricci" as EcontAccount);
  const accounts = [...new Set<EcontAccount>([first, "lorenzo-ricci", "partner"])].filter((a) => a !== "chronobg" || first === "chronobg");
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const from = day(new Date(String((o as { created_at?: string | null }).created_at ?? new Date().toISOString())).getTime() - 2 * 86_400_000);
  const to = day(Date.now() + 86_400_000);
  let reachable = false;
  for (const acc of accounts) {
    for (let page = 1; page <= 20; page++) {
      const d = await econtLiveCall<{ results?: Record<string, unknown>[]; totalPages?: number }>(acc, "Shipments/ShipmentService.getMyAWB", { dateFrom: from, dateTo: to, page, side: "sender" });
      if (!d) break;
      reachable = true;
      const hit = (d.results ?? []).find((x) => String(x.shipmentNumber ?? "").replace(/\D/g, "") === n);
      if (hit) {
        return {
          found: true, number: n, account: acc, cod: numOrNull(hit.cdAmount) ?? 0,
          receiverName: strOrNull(hit.receiverName), receiverPhone: strOrNull(hit.receiverPhone), status: strOrNull(hit.status),
        };
      }
      if (page >= (d.totalPages ?? 1)) break;
    }
  }
  // not one of ours in that window: does Econt know the number at all? (then the amount cannot be read: unknown)
  for (const acc of accounts) {
    const d = await econtLiveCall<{ shipmentStatuses?: Array<{ status?: Record<string, unknown> | null }> }>(acc, "Shipments/ShipmentService.getShipmentStatuses", { shipmentNumbers: [n] });
    if (!d) continue;
    reachable = true;
    const st = d.shipmentStatuses?.[0]?.status;
    if (st && String(st.shipmentNumber ?? "").replace(/\D/g, "") === n) {
      const rc = (st.receiverClient ?? {}) as { name?: unknown; phones?: unknown[] };
      const services = (st.services ?? {}) as { cdAmount?: unknown };
      return {
        found: true, number: n, account: acc, cod: numOrNull(st.cdAmount ?? services.cdAmount),
        receiverName: strOrNull(rc.name ?? st.receiverName), receiverPhone: strOrNull(rc.phones?.[0] ?? st.receiverPhone), status: strOrNull(st.shortDeliveryStatus),
      };
    }
    break;   // one account that answers is enough to say "not found"
  }
  return { found: false, message: reachable ? `Еконт не намира товарителница № ${n}. Провери цифрите.` : "Еконт не отговаря. Опитай пак след минута." };
}

/** Save a checked hand-made waybill on ONE parcel: it counts as created AND printed (its label is printed from Econt's app), and it
 *  moves to "Изпратени" by itself once Econt accepts it (promoteAcceptedLabels). Only while the parcel is still to ship and has no label of its own. */
export async function saveManualWaybill(sb: SupabaseClient, shipmentId: number, w: Extract<WaybillLookup, { found: true }>): Promise<boolean> {
  const now = new Date().toISOString();
  const { data } = await sb.from("order_shipments")
    .update({ econt_shipment_number: w.number, econt_label_status: "created", econt_label_error: null, econt_label_pdf_url: null, econt_label_created_at: now, econt_label_account: dbOfAccount(w.account), printed_at: now })
    .eq("id", shipmentId).eq("status", "pending").in("econt_label_status", ["none", "error", "cancelled", "pending"]).select("id");
  return !!data?.length;
}

// ── Automatic retries (owner, 04.12.2026): /api/cron/econt-label-retry ───────
// 1. "панелът се обнови точно тогава": ONE retry 30 s later (called by the old build itself, see scheduleStaleRetry; the cron
//    picks up any it missed). If that meets an old build again, the parcel says so and waits for "Опитай пак".
// 2. "Приемът е временно преустановен": a new try every 2 h for 24 h (13 tries); after the last one the guard gives Деивид the task.
// 3. A confirmed order's parcel still without a label 10 min after it was made (made after the confirm): its label now.
export type AutoRetryResult = { tried: number; made: number; results: { shipmentId: number; ok: boolean; text: string }[] };

export async function retryLabelsAuto(sb: SupabaseClient, opts: { shipmentId?: number; now?: number } = {}): Promise<AutoRetryResult> {
  const out: AutoRetryResult = { tried: 0, made: 0, results: [] };
  if (labelMode() === "off") return out;
  const now = opts.now ?? Date.now();
  let q = sb.from("order_shipments").select("id, econt_label_error, updated_at").eq("status", "pending").eq("econt_label_status", "error");
  if (opts.shipmentId != null) q = q.eq("id", opts.shipmentId);
  const { data, error } = await q.limit(200);
  if (error) throw new Error(`order_shipments: ${error.message}`);
  const rows = (data ?? []) as { id: number; econt_label_error: string | null; updated_at: string | null }[];
  // 3. a parcel of a CONFIRMED order that never got a label because it was made AFTER the confirm (a mixed order split by hand, a
  //    parcel added later): nothing else would ever make it (04.12.2026: Деивид saw "Няма товарителница" on LR-WMM4TP5Q). 10 min old.
  if (opts.shipmentId == null) {
    // parcels made in the last 7 days only: an old confirmed order may have left with a waybill made by hand and never typed in
    const { data: none } = await sb.from("order_shipments").select("id, order_id, updated_at, mixed").eq("status", "pending").eq("econt_label_status", "none")
      .is("tracking_number", null).is("handed_over_at", null).lt("updated_at", new Date(now - 10 * 60_000).toISOString())
      .gte("created_at", new Date(now - 7 * 86_400_000).toISOString()).limit(100);
    const ids = [...new Set(((none ?? []) as { order_id: number }[]).map((x) => x.order_id))];
    if (ids.length) {
      const { data: ords } = await sb.from("orders").select("*").in("id", ids).eq("status", "confirmed");
      // a one-parcel order with a waybill number on the ORDER itself has left already (typed in before parcels existed): never a second label
      const single = new Set(((none ?? []) as { order_id: number; mixed?: boolean | null }[]).filter((x) => !x.mixed).map((x) => x.order_id));
      const ok = new Set(((ords ?? []) as LabelRow[]).filter((o) => !notForEcont(o) && o.source_site !== "chronobg"
        && !(single.has(o.id) && (String((o as { tracking_number?: string | null }).tracking_number ?? "").trim() || String(o.econt_shipment_number ?? "").trim()))).map((o) => o.id));
      for (const x of (none ?? []) as { id: number; order_id: number; updated_at: string | null }[]) {
        if (!ok.has(x.order_id)) continue;
        out.tried++;
        const r = await createShipmentLabel(sb, x.id).catch((e) => ({ ok: false as const, error: String(e) }));
        if (r.ok) out.made++;
        out.results.push({ shipmentId: x.id, ok: r.ok, text: r.ok ? r.shipmentNumber : r.error });
      }
    }
  }
  // 5. COD labels of today / yesterday made before the bank-payout agreement (BANK_SINCE), not accepted by Econt: annulled and made
  //    again WITH it (owner 04.12.2026). Only when our agreement is known (else the new label could not be made: nothing is touched).
  if (opts.shipmentId == null) {
    const r = await relabelForBank(sb, now).catch((e) => { console.error("[econt-shipping] bank relabel", e); return [] as AutoRetryResult["results"]; });
    for (const x of r) { out.tried++; if (x.ok) out.made++; out.results.push(x); }
  }
  // 4. Labels made BEFORE Преглед / Тест were sent (PREGLED_SINCE), not accepted by Econt yet: annulled and made again (owner 04.12.2026)
  if (opts.shipmentId == null) {
    const r = await relabelForPregled(sb, now).catch((e) => { console.error("[econt-shipping] relabel", e); return [] as AutoRetryResult["results"]; });
    for (const x of r) { out.tried++; if (x.ok) out.made++; out.results.push(x); }
  }
  // 7. SMS от Еконт (owner 07.12.2026): labels made before it, not taken by Econt yet, get it added (same number, same PDF)
  if (opts.shipmentId == null) {
    const r = await addSmsToPending(sb, now).catch((e) => { console.error("[econt-shipping] sms", e); return [] as AutoRetryResult["results"]; });
    for (const x of r) { out.tried++; if (x.ok) out.made++; out.results.push(x); }
  }
  // 6. Paid by card / Revolut and stopped only because of an Еконтомат (owner 05.12.2026: that is fine): made now, once.
  const aps = rows.filter((r) => /Еконтомат/i.test(String(r.econt_label_error ?? "")));
  if (aps.length) {
    const { data: sh } = await sb.from("order_shipments").select("id, order_id").in("id", aps.map((r) => r.id));
    const oids = [...new Set(((sh ?? []) as { order_id: number }[]).map((x) => x.order_id))];
    const { data: ords } = oids.length ? await sb.from("orders").select("*").in("id", oids).eq("status", "confirmed") : { data: [] };
    const card = new Set(((ords ?? []) as LabelRow[]).filter((o) => o.source_site !== "chronobg" && hasCardMoney(o)).map((o) => o.id));
    for (const x of (sh ?? []) as { id: number; order_id: number }[]) {
      if (!card.has(x.order_id)) continue;
      out.tried++;
      const r = await createShipmentLabel(sb, x.id).catch((e) => ({ ok: false as const, error: String(e) }));
      if (r.ok) out.made++;
      out.results.push({ shipmentId: x.id, ok: r.ok, text: r.ok ? r.shipmentNumber : r.error });
    }
  }
  for (const row of rows) {
    if (/Еконтомат/i.test(String(row.econt_label_error ?? ""))) continue;
    const age = now - (Date.parse(row.updated_at ?? "") || 0);
    const stale = row.econt_label_error === AUTO_LABEL_STALE || (isStaleAutoError(row.econt_label_error) && row.econt_label_error !== AUTO_LABEL_STALE_AGAIN && opts.shipmentId == null);
    const tries = suspendedTry(row.econt_label_error);
    const due = stale ? age >= (opts.shipmentId != null ? 20_000 : 30_000) : tries > 0 && tries < SUSPENDED_TRIES && age >= SUSPENDED_EVERY_MS - 10 * 60_000;
    if (!due) continue;
    out.tried++;
    const r = await createShipmentLabel(sb, row.id, stale ? { autoRetry: true } : {}).catch((e) => ({ ok: false as const, error: String(e) }));
    if (r.ok) out.made++;
    out.results.push({ shipmentId: row.id, ok: r.ok, text: r.ok ? r.shipmentNumber : r.error });
  }
  return out;
}

/** Writes "товарителница A анулирана, нова B с Преглед и Тест: принтирай новия етикет" in the order's history (it is also the mark
 *  that the parcel was done: never twice). */
export const RELABEL_MARK = "с Преглед и Тест";
async function relabelForPregled(sb: SupabaseClient, now: number): Promise<AutoRetryResult["results"]> {
  if (labelMode() !== "live") return [];
  const since = new Date(now - 7 * 86_400_000).toISOString();
  const pick = () => sb.from("order_shipments").select("*").eq("status", "pending").eq("econt_label_status", "created")
    .is("handed_over_at", null).is("tracking_number", null).not("econt_label_pdf_url", "is", null).in("econt_label_account", ["lr", "partner"])
    .gte("econt_label_created_at", since);
  // (a) every label made before Преглед / Тест were sent; (b) a label WITHOUT cash on delivery (card / Revolut / €0) made before "Тест"
  //     was added to those too (TEST_ALL_SINCE, owner rule 1, 04.12.2026)
  const [a, b] = await Promise.all([
    pick().lt("econt_label_created_at", new Date(PREGLED_SINCE).toISOString()).limit(60),
    pick().lt("econt_label_created_at", new Date(TEST_ALL_SINCE).toISOString()).eq("cod_amount", 0).limit(60),
  ]);
  const data = [...new Map([...(a.data ?? []), ...(b.data ?? [])].map((r) => [(r as ShipmentRow).id, r])).values()];
  if (a.error || b.error || !data.length) return [];
  const out: AutoRetryResult["results"] = [];
  for (const s of data as ShipmentRow[]) {
    const o = await readOrder(sb, s.order_id);
    if (!o || o.status !== "confirmed" || o.source_site === "chronobg") continue;
    const old = String(s.econt_shipment_number);
    const { count } = await sb.from("order_status_log").select("order_id", { count: "exact", head: true }).eq("order_id", o.id).eq("old_status", `товарителница ${old}`).ilike("new_status", `%${RELABEL_MARK}%`);
    if (count) continue;
    const account = await accountOfShipment(sb, o, s);
    // only when Econt ANSWERS that it has not taken the parcel: no answer = not touched (the status call swallows its errors)
    const st = await getRawStatuses([old], account === "partner" ? null : account).catch(() => null);
    const raw = st?.get(old);
    if (!raw || raw.sendTime != null) continue;
    { const pre = await preflightLabel(sb, o, s); if (pre) { out.push({ shipmentId: s.id, ok: false, text: `${old}: не е пипана - новата не минава: ${pre}` }); continue; } }
    const del = await deleteInEcont(account, old).catch((e) => ({ ok: false, error: String(e) }));
    if (!del.ok) { out.push({ shipmentId: s.id, ok: false, text: `${old}: анулирането не успя: ${del.error ?? ""}` }); continue; }
    await sb.from("order_shipments").update({ econt_label_status: "cancelled", econt_label_error: null }).eq("id", s.id).eq("econt_label_status", "created");
    const r = await createShipmentLabel(sb, s.id).catch((e) => ({ ok: false as const, error: String(e) }));
    const { count: n } = await sb.from("order_status_log").select("order_id", { count: "exact", head: true }).eq("order_id", o.id);
    await sb.from("order_status_log").insert({
      order_id: o.id, old_status: `товарителница ${old}`, changed_by: null, changed_by_email: null, change_number: (n ?? 0) + 1,
      new_status: r.ok ? `анулирана, нова ${r.shipmentNumber} ${RELABEL_MARK}: принтирай новия етикет` : `анулирана (без Преглед и Тест); новата не се създаде: ${r.error.slice(0, 200)} (${RELABEL_MARK})`,
    });
    out.push({ shipmentId: s.id, ok: r.ok, text: r.ok ? `${old} -> ${r.shipmentNumber}` : `${old}: ${r.error}` });
  }
  return out;
}

// ── READ-ONLY probe (owner 04.12.2026): can Econt still add "Преглед" / "Тест" to shipments already on their way? ──
// Runs once from the retry cron: asks LabelService.checkPossibleShipmentEditions for every panel COD label of the last 7 days made
// before PREGLED_SINCE that Econt has accepted, and stores Econt's answer in health_status "_pregled_probe". Changes nothing.
export async function probePregledEditions(sb: SupabaseClient): Promise<number> {
  if (labelMode() !== "live") return 0;
  const { data: done } = await sb.from("health_status").select("key").eq("key", "_pregled_probe").maybeSingle();
  if (done) return 0;
  const since = new Date(PREGLED_SINCE - 7 * 86_400_000).toISOString();
  const { data } = await sb.from("order_shipments").select("econt_shipment_number, econt_label_account, status, cod_amount")
    .in("status", ["shipped", "returning"]).eq("econt_label_status", "created").in("econt_label_account", ["lr", "partner"])
    .gte("econt_label_created_at", since).lt("econt_label_created_at", new Date(PREGLED_SINCE).toISOString()).limit(200);
  const rows = ((data ?? []) as { econt_shipment_number: string | null; econt_label_account: string }[]).filter((r) => r.econt_shipment_number);
  const answer: Record<string, unknown> = {};
  for (let i = 0; i < rows.length; i += 20) {
    const part = rows.slice(i, i + 20);
    const acc = accountOfDb(part[0].econt_label_account);
    try {
      const r = await econtCall<{ possibleShipmentEditions?: { shipmentNum?: number; possibleShipmentEditions?: string[] }[] }>(acc, "Shipments/LabelService.checkPossibleShipmentEditions", { shipmentNums: part.map((p) => Number(p.econt_shipment_number)) });
      for (const x of r.possibleShipmentEditions ?? []) answer[String(x.shipmentNum)] = x.possibleShipmentEditions ?? [];
    } catch (e) { answer[`error_${i}`] = e instanceof Error ? e.message : String(e); }
  }
  await sb.from("health_status").upsert({ key: "_pregled_probe", ok: true, title: "Преглед/Тест: възможни редакции (само четене)", detail: JSON.stringify({ at: new Date().toISOString(), count: rows.length, answer }), checked_at: new Date().toISOString() }, { onConflict: "key" });
  return rows.length;
}

// ── Bank payout: re-make today's / yesterday's COD labels made without the agreement (owner 04.12.2026) ──
export const BANK_MARK = "с НП по банков път";
async function relabelForBank(sb: SupabaseClient, now: number): Promise<AutoRetryResult["results"]> {
  if (labelMode() !== "live") return [];
  const ag = await cdAgreementOf("lorenzo-ricci");
  await sb.from("health_status").upsert({ key: "_cd_agreement", ok: !!ag.num, title: "Споразумение за НП по банков път", detail: JSON.stringify({ at: new Date(now).toISOString(), num: ag.num, holder: ag.holder, why: ag.why ?? null, fromEnv: !!(process.env.ECONT_LR_CD_AGREEMENT ?? "").trim() }), checked_at: new Date(now).toISOString() }, { onConflict: "key" });
  if (!ag.num) return [];
  const since = new Date(now - 2 * 86_400_000).toISOString();
  const { data, error } = await sb.from("order_shipments").select("*").eq("status", "pending").eq("econt_label_status", "created")
    .is("handed_over_at", null).is("tracking_number", null).not("econt_label_pdf_url", "is", null).eq("econt_label_account", "lr").gt("cod_amount", 0)
    .gte("econt_label_created_at", since).lt("econt_label_created_at", new Date(BANK_SINCE).toISOString()).limit(80);
  if (error || !data?.length) return [];
  const out: AutoRetryResult["results"] = [];
  for (const s of data as ShipmentRow[]) {
    const o = await readOrder(sb, s.order_id);
    if (!o || o.status !== "confirmed" || o.source_site === "chronobg" || hasCardMoney(o)) continue;
    const old = String(s.econt_shipment_number);
    const { count } = await sb.from("order_status_log").select("order_id", { count: "exact", head: true }).eq("order_id", o.id).eq("old_status", `товарителница ${old}`).ilike("new_status", `%${BANK_MARK}%`);
    if (count) continue;
    // only when Econt ANSWERS that it has not taken the parcel
    const st = await getRawStatuses([old], "lorenzo-ricci").catch(() => null);
    const raw = st?.get(old);
    if (!raw || raw.sendTime != null) continue;
    // the NEW label must pass Econt's validate (and our check) BEFORE the old one is annulled: else nothing is touched
    const pre = await preflightLabel(sb, o, s);
    if (pre) { out.push({ shipmentId: s.id, ok: false, text: `${old}: не е пипана - новата не минава: ${pre}` }); continue; }
    const del = await deleteInEcont("lorenzo-ricci", old).catch((e) => ({ ok: false, error: String(e) }));
    if (!del.ok) { out.push({ shipmentId: s.id, ok: false, text: `${old}: анулирането не успя: ${del.error ?? ""}` }); continue; }
    await sb.from("order_shipments").update({ econt_label_status: "cancelled", econt_label_error: null }).eq("id", s.id).eq("econt_label_status", "created");
    const r = await createShipmentLabel(sb, s.id).catch((e) => ({ ok: false as const, error: String(e) }));
    const { count: n } = await sb.from("order_status_log").select("order_id", { count: "exact", head: true }).eq("order_id", o.id);
    await sb.from("order_status_log").insert({
      order_id: o.id, old_status: `товарителница ${old}`, changed_by: null, changed_by_email: null, change_number: (n ?? 0) + 1,
      new_status: r.ok ? `анулирана (НП в брой), нова ${r.shipmentNumber} ${BANK_MARK}: принтирай новия етикет` : `анулирана (НП в брой); новата не се създаде: ${r.error.slice(0, 200)} (${BANK_MARK})`,
    });
    out.push({ shipmentId: s.id, ok: r.ok, text: r.ok ? `${old} -> ${r.shipmentNumber}` : `${old}: ${r.error}` });
  }
  return out;
}

/** Would a NEW label for this parcel be accepted? Built as for real, checked by our gate and by Econt's "validate" (creates nothing).
 *  null = yes; else why not. Used before an old label is annulled to be made again. */
async function preflightLabel(sb: SupabaseClient, o: LabelRow, s: ShipmentRow): Promise<string | null> {
  const prep = await prepareLabel(sb, o, s, customerPaysFor(o, s));
  if (!prep.ok) return prep.error;
  const fresh = splitOrder(o as LabelRow & SplitOrder).find((p) => p.group === s.ship_group);
  const bad = validateEcontPayload(prep.built.label, {
    sourceSite: o.source_site, account: prep.account, expectedOffice: prep.expectedOffice, paidOnline: hasCardMoney(o),
    expectedCod: hasCardMoney(o) || !fresh ? 0 : labelCodOf({ cod_amount: fresh.cod, shipping_amount: fresh.shipping }), receiverPays: customerPaysFor(o, s),
    cdAgreement: prep.cdAgreement,
  });
  if (bad.length) return bad.join("; ");
  try { await firstAccepted(prep.account, prep.variants, "validate"); return null; }
  catch (e) { return e instanceof Error ? e.message : String(e); }
}

// ── Bank payout for COD labels made BEFORE the agreement that are already on their way (owner 07.12.2026: "оправи го, да са по
// банка"). Econt's edition "Промяна начина на изплащане на наложен платеж" through LabelService.updateLabel: the same shipment
// number, only the services (cdPayOptionsTemplate = our agreement + the packing list the agreement needs). Any extra Econt fee is
// paid by us (sender, credit). Controlled by health_status "_np_bank_edit": phase "probe" = ONE shipment, then it stops and waits;
// phase "run" (set by hand after the probe is checked) = the rest, 10 per cron run; "stop" = nothing. Every answer is stored.
const NP_EDIT = "Промяна начина на изплащане на наложен платеж";
export async function editCodPayoutToBank(sb: SupabaseClient): Promise<number> {
  if (labelMode() !== "live") return 0;
  const { data: hs } = await sb.from("health_status").select("detail").eq("key", "_np_bank_edit").maybeSingle();
  type Prog = { phase: "probe" | "wait" | "run" | "stop" | "done"; done: Record<string, string>; at?: string };
  const prog: Prog = hs ? (JSON.parse(String((hs as { detail: string }).detail)) as Prog) : { phase: "probe", done: {} };
  // after the probe: ONE read-only look at the probed parcel in Econt (its status / services as Econt has them now), stored once
  if (prog.phase === "wait" && !("look" in prog)) {
    const num = Object.keys(prog.done).find((k) => prog.done[k].startsWith("ОК"));
    if (num) {
      try {
        const r = await econtCall<unknown>("lorenzo-ricci", "Shipments/ShipmentService.getShipmentStatuses", { shipmentNumbers: [num] });
        (prog as Prog & { look?: string }).look = JSON.stringify(r).slice(0, 12000);
      } catch (e) { (prog as Prog & { look?: string }).look = `грешка: ${e instanceof Error ? e.message : e}`; }
      prog.at = new Date().toISOString();
      await sb.from("health_status").upsert({ key: "_np_bank_edit", ok: true, title: "НП по банков път: редакция на пратки на път", detail: JSON.stringify(prog), checked_at: prog.at }, { onConflict: "key" });
    }
    return 0;
  }
  if (prog.phase !== "probe" && prog.phase !== "run") return 0;
  const ag = await cdAgreementOf("lorenzo-ricci");
  if (!ag.num) return 0;
  const { data } = await sb.from("order_shipments").select("*").eq("econt_label_status", "created").eq("econt_label_account", "lr")
    .gt("cod_amount", 0).lt("econt_label_created_at", new Date(BANK_SINCE).toISOString())
    .gte("econt_label_created_at", new Date(BANK_SINCE - 14 * 86_400_000).toISOString())
    .eq("status", "shipped").is("delivered_at", null).not("econt_shipment_number", "is", null).limit(200);
  const todo = ((data ?? []) as ShipmentRow[]).filter((s) => !prog.done[String(s.econt_shipment_number)]);
  const save = async (p: Prog) => {
    p.at = new Date().toISOString();
    await sb.from("health_status").upsert({ key: "_np_bank_edit", ok: true, title: "НП по банков път: редакция на пратки на път", detail: JSON.stringify(p), checked_at: p.at }, { onConflict: "key" });
  };
  let n = 0;
  for (const s of todo) {
    if (n >= (prog.phase === "probe" ? 1 : 10)) break;
    const num = String(s.econt_shipment_number);
    const o = await readOrder(sb, s.order_id);
    if (!o || o.source_site === "chronobg" || hasCardMoney(o) || o.status === "cancelled") { prog.done[num] = "пропусната (не е НП на LR)"; continue; }
    const st = (await getRawStatuses([num], "lorenzo-ricci").catch(() => null))?.get(num);
    if (!st) { prog.done[num] = "пропусната: Еконт не върна статус"; continue; }
    if (st.deliveryTime != null || st.cdCollectedTime != null) { prog.done[num] = "доставена (за писмото)"; continue; }
    let can: string[] = [];
    try {
      const r = await econtCall<{ possibleShipmentEditions?: { shipmentNum?: number; possibleShipmentEditions?: string[] }[] }>("lorenzo-ricci", "Shipments/LabelService.checkPossibleShipmentEditions", { shipmentNums: [Number(num)] });
      can = r.possibleShipmentEditions?.[0]?.possibleShipmentEditions ?? [];
    } catch (e) { prog.done[num] = `проверката не мина: ${e instanceof Error ? e.message : e}`; n++; continue; }
    if (!can.includes(NP_EDIT)) { prog.done[num] = `не може: ${can.join(", ") || "няма възможни редакции"}`; continue; }
    // the label is built as for a confirmed order (these are already "shipped"; only its services are sent to Econt)
    const prep = await prepareLabel(sb, { ...o, status: "confirmed" }, s);
    if (!prep.ok) { prog.done[num] = `не е пипана: ${prep.error}`; continue; }
    const full = prep.built.label as Record<string, unknown>;
    // only the payout: the SMS flag (07.12.2026) is not one of Econt's editions for a parcel on its way, so it is not sent here
    const { smsNotification: _sms, ...services } = (full.services ?? {}) as Record<string, unknown>;
    void _sms;
    const label: Record<string, unknown> = { shipmentNumber: Number(num), services };
    if (full.packingListType) { label.packingListType = full.packingListType; label.packingList = full.packingList; }
    try {
      const r = await econtCall<unknown>("lorenzo-ricci", "Shipments/LabelService.updateLabel", { label, paymentAdditionPrice: { side: "sender", method: "credit" } });
      prog.done[num] = `ОК: ${JSON.stringify(r).slice(0, 6000)}`;
      const { count } = await sb.from("order_status_log").select("order_id", { count: "exact", head: true }).eq("order_id", o.id);
      await sb.from("order_status_log").insert({ order_id: o.id, old_status: `товарителница ${num}`, new_status: `НП по банков път (${ag.num}): редакция в Еконт`, changed_by: null, changed_by_email: "система", change_number: (count ?? 0) + 1 });
    } catch (e) {
      prog.done[num] = `грешка: ${e instanceof Error ? e.message : e}`;
    }
    n++;
  }
  if (prog.phase === "probe" && n > 0) prog.phase = "wait";
  if (prog.phase === "run" && !todo.some((s) => !prog.done[String(s.econt_shipment_number)])) prog.phase = "done";
  await save(prog);
  return n;
}

// ── SMS от Еконт to the receiver (owner 07.12.2026: "задължително") ──
// Every new LR label has services.smsNotification (buildLabel). A label made BEFORE that and not taken by Econt yet gets it added with
// LabelService.updateLabel: the SAME shipment number and PDF (demo 07.12.2026), so nothing is reprinted. The label is built again as
// for real and must pass our gate and Econt's validate first; after the update Econt's status must show SMS_NOTIFICATION. A parcel
// Econt has already taken cannot get it: SMS is not among Econt's editions for a parcel on its way (probe 04.12.2026).
export const SMS_MARK = "SMS от Еконт добавено";
// Decided from Econt's OWN status at the start of each run (07.12.2026: read seconds after updateLabel, Econt still shows the old
// services; 30 min later 40 of 47 had SMS). At most SMS_TRIES updates per label. updateLabel refuses a €0 line in the опис ("Некоректни
// данни в поле цена": watch + free cardholder) although createLabel takes it: those lines are left out here, the sum is still the COD.
const SMS_TRIES = 3;
async function addSmsToPending(sb: SupabaseClient, now: number): Promise<AutoRetryResult["results"]> {
  if (labelMode() !== "live") return [];
  const { data, error } = await sb.from("order_shipments").select("*").eq("status", "pending").eq("econt_label_status", "created")
    .is("handed_over_at", null).is("tracking_number", null).not("econt_label_pdf_url", "is", null).in("econt_label_account", ["lr", "partner"])
    .gte("econt_label_created_at", new Date(now - 14 * 86_400_000).toISOString()).limit(80);
  if (error || !data?.length) return [];
  const { data: hs0 } = await sb.from("health_status").select("detail").eq("key", "_sms_backfill").maybeSingle();
  const prev = hs0 ? (JSON.parse(String((hs0 as { detail: string }).detail)) as { log?: Record<string, string>; tries?: Record<string, number> }) : {};
  const log: Record<string, string> = { ...(prev.log ?? {}) };
  const tries: Record<string, number> = { ...(prev.tries ?? {}) };
  // the first run (09:45) made one update on every number it logged without an Econt error
  for (const [k, v] of Object.entries(prev.log ?? {})) if (tries[k] == null && /^updateLabel мина/.test(v)) tries[k] = 1;
  const out: AutoRetryResult["results"] = [];
  const svcOf = (x: unknown) => (((x ?? {}) as { services?: { type?: string | null }[] | null }).services ?? []);
  const hasSms = (x: unknown) => svcOf(x).some((v) => String(v?.type ?? "").toUpperCase() === "SMS_NOTIFICATION");
  let changed = false;
  for (const s of data as ShipmentRow[]) {
    const num = String(s.econt_shipment_number);
    if (/^(ОК|има SMS)/.test(log[num] ?? "")) continue;
    // after the last update one more status read is still owed (Econt lags): only then the label is given up
    if ((tries[num] ?? 0) >= SMS_TRIES && !/^(заявено|не мина след \d+ опита: Еконт не показва SMS$)/.test(log[num] ?? "")) continue;
    const o = await readOrder(sb, s.order_id);
    if (!o || o.status !== "confirmed" || o.source_site === "chronobg") continue;
    const account = await accountOfShipment(sb, o, s);
    let raw: unknown = null;
    try {
      const r = await econtCall<{ shipmentStatuses?: { status?: Record<string, unknown> | null }[] }>(account, "Shipments/ShipmentService.getShipmentStatuses", { shipmentNumbers: [num] });
      raw = r.shipmentStatuses?.[0]?.status ?? null;
    } catch { raw = null; }
    if (!raw) continue;
    changed = true;
    if (hasSms(raw)) {
      log[num] = (tries[num] ?? 0) > 0 ? "ОК: SMS добавено (Еконт го показва)" : "има SMS";
      if ((tries[num] ?? 0) > 0) {
        const { count } = await sb.from("order_status_log").select("order_id", { count: "exact", head: true }).eq("order_id", o.id).eq("old_status", `товарителница ${num}`).ilike("new_status", `${SMS_MARK} (същият%`);
        if (!count) {
          const { count: n } = await sb.from("order_status_log").select("order_id", { count: "exact", head: true }).eq("order_id", o.id);
          await sb.from("order_status_log").insert({ order_id: o.id, old_status: `товарителница ${num}`, new_status: `${SMS_MARK} (същият номер и етикет)`, changed_by: null, changed_by_email: "система", change_number: (n ?? 0) + 1 });
        }
        out.push({ shipmentId: s.id, ok: true, text: `${num}: SMS добавено` });
      }
      continue;
    }
    if ((raw as { sendTime?: unknown }).sendTime != null) { log[num] = "Еконт вече я е приел: SMS не може да се добави"; continue; }
    if ((tries[num] ?? 0) >= SMS_TRIES) {
      // owner 07.12.2026: "трябва да може автоматично". Econt kept the same number without SMS after 3 updates: the label is made
      // AGAIN (a new label always carries SMS). Only while it is NOT printed (no paper label can be on the box yet) and only when the
      // new one passes Econt's validate first; a printed one is left as it is and listed.
      if ((s as { printed_at?: string | null }).printed_at) { log[num] = `не мина след ${SMS_TRIES} опита; етикетът е принтиран: не е пипана`; continue; }
      const pre = await preflightLabel(sb, o, s);
      if (pre) { log[num] = `не мина след ${SMS_TRIES} опита; новата не минава: ${pre}`; continue; }
      const del = await deleteInEcont(account, num).catch((e) => ({ ok: false, error: String(e) }));
      if (!del.ok) { log[num] = `не мина след ${SMS_TRIES} опита; анулирането не успя: ${del.error ?? ""}`; continue; }
      await sb.from("order_shipments").update({ econt_label_status: "cancelled", econt_label_error: null }).eq("id", s.id).eq("econt_label_status", "created");
      const r = await createShipmentLabel(sb, s.id).catch((e) => ({ ok: false as const, error: String(e) }));
      const { count: n } = await sb.from("order_status_log").select("order_id", { count: "exact", head: true }).eq("order_id", o.id);
      await sb.from("order_status_log").insert({
        order_id: o.id, old_status: `товарителница ${num}`, changed_by: null, changed_by_email: "система", change_number: (n ?? 0) + 1,
        new_status: r.ok ? `анулирана (без SMS), нова ${r.shipmentNumber} със SMS от Еконт: принтирай новия етикет` : `анулирана (без SMS); новата не се създаде: ${r.error.slice(0, 200)}`,
      });
      log[num] = r.ok ? `ОК: направена наново ${r.shipmentNumber} (със SMS)` : `анулирана, новата не се създаде: ${r.error.slice(0, 200)}`;
      out.push({ shipmentId: s.id, ok: r.ok, text: r.ok ? `${num} -> ${r.shipmentNumber} (SMS)` : `${num}: ${r.error}` });
      continue;
    }
    const pre = await preflightLabel(sb, o, s);
    if (pre) { log[num] = `не е пипана - новата не минава: ${pre}`; tries[num] = SMS_TRIES; continue; }
    const prep = await prepareLabel(sb, o, s, customerPaysFor(o, s));
    if (!prep.ok) continue;
    let variant: Record<string, unknown>;
    try { variant = { ...((await firstAccepted<unknown>(prep.account, prep.variants, "validate")).label as Record<string, unknown>) }; }
    catch (e) { log[num] = `validate: ${e instanceof Error ? e.message : e}`; tries[num] = (tries[num] ?? 0) + 1; continue; }
    if (Array.isArray(variant.packingList)) variant.packingList = (variant.packingList as { price: number }[]).filter((e) => Number(e.price) > 0);
    // a label made before the contents text (29.12.2026) keeps its old one: this update only adds the SMS
    if (!(Date.parse(String((s as { econt_label_created_at?: string | null }).econt_label_created_at ?? "")) >= CONTENTS_SINCE)) variant.shipmentDescription = CONTENTS_FALLBACK;
    tries[num] = (tries[num] ?? 0) + 1;
    try {
      await econtCall<unknown>(prep.account, "Shipments/LabelService.updateLabel", { label: { ...variant, shipmentNumber: num } });
      log[num] = `заявено (опит ${tries[num]}): проверка при следващото минаване`;
    } catch (e) { log[num] = `updateLabel: ${e instanceof Error ? e.message : e}`; out.push({ shipmentId: s.id, ok: false, text: `${num}: SMS не е добавено: ${e instanceof Error ? e.message : e}` }); }
  }
  if (changed) await sb.from("health_status").upsert({ key: "_sms_backfill", ok: true, title: "SMS от Еконт: добавяне към стари товарителници", detail: JSON.stringify({ at: new Date(now).toISOString(), log, tries }), checked_at: new Date(now).toISOString() }, { onConflict: "key" });
  return out;
}

// ONE-OFF, READ-ONLY (07.12.2026): after the SMS run Econt's status (read with our LR login) showed no SMS on 37 updated labels.
// Asks each label's OWN account for its status (services) and lists our waybills made today, so it can be seen whether the update
// changed the label, made a new number, or only the read was wrong. Stored in health_status "_sms_diag". Changes nothing.
export async function smsDiag(sb: SupabaseClient): Promise<void> {
  if (labelMode() !== "live") return;
  const { data: done } = await sb.from("health_status").select("key").eq("key", "_sms_diag").maybeSingle();
  if (done) return;
  const { data: hs } = await sb.from("health_status").select("detail").eq("key", "_sms_backfill").maybeSingle();
  const nums = Object.keys(hs ? ((JSON.parse(String((hs as { detail: string }).detail)) as { log?: Record<string, string> }).log ?? {}) : {});
  if (!nums.length) return;
  const { data: rows } = await sb.from("order_shipments").select("econt_shipment_number, econt_label_account").in("econt_shipment_number", nums);
  const out: Record<string, unknown> = {};
  const byAcc = new Map<EcontAccount, string[]>();
  for (const r of (rows ?? []) as { econt_shipment_number: string; econt_label_account: string | null }[]) {
    const a = accountOfDb(r.econt_label_account === "demo" ? "lr" : r.econt_label_account);
    byAcc.set(a, [...(byAcc.get(a) ?? []), r.econt_shipment_number]);
  }
  for (const [acc, list] of byAcc) {
    for (const [label, login] of [["own", acc], ["lr", "lorenzo-ricci" as EcontAccount]] as const) {
      if (label === "lr" && acc === "lorenzo-ricci") continue;
      try {
        const r = await econtCall<{ shipmentStatuses?: { status?: Record<string, unknown> | null; error?: unknown }[] }>(login, "Shipments/ShipmentService.getShipmentStatuses", { shipmentNumbers: list });
        for (const x of r.shipmentStatuses ?? []) {
          const st = x.status ?? {};
          const n = String(st.shipmentNumber ?? "?");
          const svc = ((st.services ?? []) as { type?: string; price?: number; paymentSide?: string }[]).map((v) => `${v.type}:${v.price}:${v.paymentSide ?? ""}`);
          out[`${acc}/${label}/${n}`] = { svc, send: st.sendTime ?? null, status: st.shortDeliveryStatus ?? null, recvDue: st.receiverDueAmount ?? null, err: x.error ? JSON.stringify(x.error).slice(0, 200) : null };
        }
      } catch (e) { out[`${acc}/${label}/error`] = e instanceof Error ? e.message : String(e); }
    }
    try {
      const today = new Date().toISOString().slice(0, 10);
      const r = await econtCall<{ results?: { shipmentNumber?: string | number; createdTime?: number; createdDate?: number; status?: string }[] }>(acc, "Shipments/ShipmentService.getMyAWB", { dateFrom: today, dateTo: today, side: "sender", page: 1 });
      out[`${acc}/awb-today`] = (r.results ?? []).map((w) => `${w.shipmentNumber}@${new Date(Number(w.createdDate ?? w.createdTime ?? 0)).toISOString().slice(11, 16)}:${w.status ?? ""}`);
    } catch (e) { out[`${acc}/awb-error`] = e instanceof Error ? e.message : String(e); }
  }
  await sb.from("health_status").upsert({ key: "_sms_diag", ok: true, title: "SMS: проверка след добавянето (само четене)", detail: JSON.stringify({ at: new Date().toISOString(), out }), checked_at: new Date().toISOString() }, { onConflict: "key" });
}

// ONE-OFF, READ-ONLY (owner 11.12.2026 "НП не е по банка, няма SMS"): what Econt itself holds, with OUR login. (1) the profile's
// cash-on-delivery payout templates (cdPayOptions: num, method, IBAN, holder) and (2) every LR panel label since 04.12: its services
// (SMS / CD) and every field whose name speaks of cd / pay / bank / iban, plus 3 labels in full. Stored in health_status "_np_diag".
// Changes nothing in Econt or in our data.
export async function npPayoutDiag(sb: SupabaseClient): Promise<void> {
  if (labelMode() !== "live") return;
  const { data: done } = await sb.from("health_status").select("key").eq("key", "_np_diag").maybeSingle();
  if (done) return;
  const out: Record<string, unknown> = { at: new Date().toISOString(), envAgreement: (process.env.ECONT_LR_CD_AGREEMENT ?? "").trim() || null, envUserSet: !!(process.env.ECONT_USER ?? "").trim() };
  try {
    const prof = await econtCall<{ profiles?: Record<string, unknown>[] }>("lorenzo-ricci", "Profile/ProfileService.getClientProfiles", {});
    out.profiles = (prof.profiles ?? []).map((p) => ({ client: (p.client as { name?: string; number?: string } | undefined)?.name ?? null, clientNumber: (p.client as { clientNumber?: string } | undefined)?.clientNumber ?? null, cdPayOptions: p.cdPayOptions ?? null, keys: Object.keys(p) }));
  } catch (e) { out.profileError = e instanceof Error ? e.message : String(e); }
  const { data: rows } = await sb.from("order_shipments").select("econt_shipment_number, econt_label_created_at, cod_amount").eq("econt_label_account", "lr").not("econt_shipment_number", "is", null).not("econt_label_created_at", "is", null).gte("econt_label_created_at", "2026-12-04T00:00:00Z").limit(1000);
  const list = ((rows ?? []) as { econt_shipment_number: string; econt_label_created_at: string; cod_amount: number | null }[]);
  const meta = new Map(list.map((r) => [r.econt_shipment_number, r]));
  const labels: Record<string, unknown> = {};
  const full: Record<string, unknown>[] = [];
  const nums = list.map((r) => r.econt_shipment_number);
  for (let i = 0; i < nums.length; i += 50) {
    try {
      const r = await econtCall<{ shipmentStatuses?: { status?: Record<string, unknown> | null; error?: unknown }[] }>("lorenzo-ricci", "Shipments/ShipmentService.getShipmentStatuses", { shipmentNumbers: nums.slice(i, i + 50) });
      for (const x of r.shipmentStatuses ?? []) {
        const st = x.status ?? {};
        const n = String(st.shipmentNumber ?? "?");
        const m = meta.get(n);
        const svc = ((st.services ?? []) as { type?: string; price?: number; paymentSide?: string }[]).map((v) => `${v.type}:${v.price}:${v.paymentSide ?? ""}`);
        const pay: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(st)) if (/cd|pay|bank|iban|agree/i.test(k) && v !== null && v !== "" && v !== 0) pay[k] = v;
        labels[n] = { made: m?.econt_label_created_at ?? null, cod: m?.cod_amount ?? null, svc, pay, status: st.shortDeliveryStatus ?? null, err: x.error ? JSON.stringify(x.error).slice(0, 200) : null };
        if (full.length < 3 && Number(m?.cod_amount ?? 0) > 0) { const { trackingEvents: _t, ...rest } = st; full.push(rest); }
      }
    } catch (e) { labels[`error@${i}`] = e instanceof Error ? e.message : String(e); }
  }
  out.labels = labels; out.full = full;
  await sb.from("health_status").upsert({ key: "_np_diag", ok: true, title: "НП по банка + SMS: какво има в Еконт (само четене)", detail: JSON.stringify(out), checked_at: new Date().toISOString() }, { onConflict: "key" });
}

// ── Owner 07.12.2026 evening: the orders the automatic confirmation released on 07.12 go back to "За обаждане" BEFORE they leave ──
// Only those Econt has NOT taken yet (asked from Econt itself; no answer = not touched). Their label STAYS (not annulled): "Потвърди"
// after the call uses it (createShipmentLabel answers "already"), "Отказана" annuls it (cancelParcelsOf). Runs ONCE from the retry
// cron (health_status "_auto_return_0712" holds the answer).
export const AUTO_RELEASED_MARK = "Авто-пусната 7 Dec — обади се преди пращане";
const AUTO_RELEASED_REFS = ["LR-4YV448RR", "LR-5GZ6GPA4", "LR-VD9QP2QJ", "LR-ZLYFY6LV", "LR-HV4WMUY2", "LR-YSPYUYNY", "LR-ND9V8DPK", "LR-4U5A773Y",
  "LR-WQKFENQT", "LR-58UUL64F", "LR-GH6LTHV6", "LR-ZJBGCAJE", "LR-X8Q247TB", "LR-YUET8VFS", "LR-R2QB4EG7", "LR-BV5JA2BQ", "LR-M6MM6S24",
  "LR-X4FXYP4T", "LR-ST3BU4DA", "LR-Q54JYW85", "LR-H94TV8GF", "LR-PNPHWPRH", "LR-SL726L6V"];
export async function returnAutoReleased(sb: SupabaseClient): Promise<void> {
  const KEY = "_auto_return_0712";
  const { data: done } = await sb.from("health_status").select("key").eq("key", KEY).maybeSingle();
  if (done) return;
  const returned: string[] = [], accepted: string[] = [], kept: string[] = [];
  const { data } = await sb.from("orders").select("id, order_ref, status, auto_confirm_state").in("order_ref", AUTO_RELEASED_REFS);
  const ships = await readShipments(sb, ((data ?? []) as { id: number }[]).map((o) => o.id));
  for (const o of (data ?? []) as { id: number; order_ref: string; status: string; auto_confirm_state: string | null }[]) {
    if (o.status !== "confirmed" || o.auto_confirm_state !== "done") { kept.push(`${o.order_ref} (${o.status})`); continue; }
    const parts = (ships.get(o.id) ?? []).filter((s) => s.status !== "cancelled");
    let taken = false, unknown = false;
    for (const s of parts) {
      if (s.status !== "pending" || s.handed_over_at || s.tracking_number) { taken = true; continue; }
      if (s.econt_label_status !== "created") continue;
      const a = await shipmentAcceptedByEcont(sb, s);
      if (a === true) taken = true; else if (a == null) unknown = true;
    }
    if (taken) { accepted.push(o.order_ref); continue; }
    if (unknown) { kept.push(`${o.order_ref} (Еконт не отговори)`); continue; }
    const { data: w } = await sb.from("orders").update({ status: "new", call_state: "pending", auto_confirm_state: "returned", auto_confirm_skip_reason: AUTO_RELEASED_MARK })
      .eq("id", o.id).eq("status", "confirmed").select("id");
    if (!w?.length) { kept.push(`${o.order_ref} (междувременно променена)`); continue; }
    const { count } = await sb.from("order_status_log").select("order_id", { count: "exact", head: true }).eq("order_id", o.id);
    await sb.from("order_status_log").insert({ order_id: o.id, old_status: "авто-потвърждение", new_status: `върната за обаждане: ${AUTO_RELEASED_MARK} (товарителницата остава)`, changed_by: null, changed_by_email: "система", change_number: (count ?? 0) + 1 });
    returned.push(o.order_ref);
  }
  // Econt did not answer about some: not marked done, the next run (30 min) asks again for those (the others are no longer 'confirmed'
  // + 'done', so they are not touched twice). Only the answer is stored meanwhile, under another key.
  const unknown = kept.some((k) => /Еконт не отговори/.test(k));
  { // earlier partial runs: their returned / accepted orders stay in the answer
    const { data: prev } = await sb.from("health_status").select("detail").eq("key", `${KEY}_partial`).maybeSingle();
    const p = prev ? (JSON.parse(String((prev as { detail: string }).detail)) as { returned?: string[]; accepted?: string[] }) : {};
    for (const r of p.returned ?? []) if (!returned.includes(r)) returned.push(r);
    for (const r of p.accepted ?? []) if (!accepted.includes(r)) accepted.push(r);
    for (let i = kept.length - 1; i >= 0; i--) if (returned.some((r) => kept[i].startsWith(`${r} `))) kept.splice(i, 1);
  }
  await sb.from("health_status").upsert({ key: unknown ? `${KEY}_partial` : KEY, ok: !unknown, title: "Авто-пуснатите 07.12: върнати за обаждане", detail: JSON.stringify({ at: new Date().toISOString(), returned, accepted, kept }), checked_at: new Date().toISOString() }, { onConflict: "key" });
}
