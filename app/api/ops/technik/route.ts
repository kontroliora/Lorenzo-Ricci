// "Техник" (owner, 03.12.2026): the scheduled maintenance agent on the owner's Mac (3× a day) has no browser session, so it reaches
// what only the server can do through here. Auth: "Authorization: Bearer <a service key of our Supabase project>" - whoever holds
// one can already read and write the whole database, so this opens nothing new. POST {action, ...}:
//   st      {numbers}            Econt getShipmentStatuses, COD / status fields only               (read)
//   scan    {day, phones}        every waybill of one day for the given phones (8-digit cores)    (read)
//   probe   {numbers}            what the guard reads from Econt for these waybills                 (read)
//   dry     {}                   the shipment guard's problems right now, nothing written / sent  (read)
//   refresh {}                   the guard re-reads Econt and stores its list, sends nothing
//   annul   {numbers, confirm}   cancel NEVER-HANDED-OVER waybills that no order / parcel uses (Econt refuses nothing else here)
//   reminders {}                 who would get the "пратката ви чака в офиса" e-mail right now - nothing claimed or sent  (read)
//   report  {text}               one Telegram message to the owner's group ("Техник · HH:MM: …")
import { NextRequest, NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { getEcontAuth, getRawStatuses } from "@/lib/econt";
import { runShipmentGuard, scanDay, toStatus } from "@/lib/shipment-guard-server";
import { pickupInfoOf } from "@/lib/partner/pickup";
import { sendTelegram } from "@/lib/telegram";
import { sendReminders } from "@/lib/shipment-notify";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

// The key on the owner's Mac and the one in Vercel may be different service keys of the same project (legacy JWT / new secret key),
// so the key is not compared as text: it is ACCEPTED when the database itself lets it read admin_users (RLS hides that table from
// the public anon key; only a service key sees the rows). Remembered per instance for 10 minutes.
const okKeys = new Map<string, number>();
async function authorized(h: string | null): Promise<boolean> {
  const got = (h ?? "").replace(/^Bearer\s+/i, "").replace(/\s/g, "");
  if (got.length < 30) return false;
  const want = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").replace(/\s/g, "");
  if (want && want.length === got.length && timingSafeEqual(Buffer.from(want), Buffer.from(got))) return true;
  const hash = createHash("sha256").update(got).digest("hex");
  if ((okKeys.get(hash) ?? 0) > Date.now()) return true;
  const url = (process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/$/, "");
  if (!url) return false;
  try {
    const r = await fetch(`${url}/rest/v1/admin_users?select=role&role=eq.owner&limit=1`, { headers: { apikey: got, Authorization: `Bearer ${got}` }, cache: "no-store", signal: AbortSignal.timeout(8000) });
    const rows = r.ok ? ((await r.json().catch(() => [])) as unknown[]) : [];
    if (Array.isArray(rows) && rows.length > 0) { okKeys.set(hash, Date.now() + 10 * 60_000); return true; }
  } catch { /* no answer = no */ }
  return false;
}

const numsOf = (v: unknown) => [...new Set((Array.isArray(v) ? v : String(v ?? "").split(",")).map((x) => String(x).replace(/\D/g, "")).filter((x) => /^\d{10,14}$/.test(x)))].slice(0, 60);
const DELETE_URL = "https://ee.econt.com/services/Shipments/LabelService.deleteLabels.json";

async function statuses(nums: string[]) {
  const m = await getRawStatuses(nums, "lorenzo-ricci");
  return nums.map((n) => {
    const x = m.get(n) as Record<string, unknown> | undefined;
    if (!x) return { n, found: false };
    const services = (x.services as { type?: string; count?: number; paymentSide?: string }[] | undefined) ?? [];
    return { n, found: true, short: x.shortDeliveryStatus, sendTime: x.sendTime, deliveryTime: x.deliveryTime, senderOffice: x.senderOfficeCode,
      cdCollectedAmount: x.cdCollectedAmount, services: services.map((s) => `${s.type}:${s.count}:${s.paymentSide}`),
      next: x.nextShipments, desc: x.shipmentDescription };
  });
}

/** Refused unless: no order / parcel uses the number AND Econt has not taken it (no sendTime, "awaiting"). */
async function annulCheck(nums: string[]) {
  const sb = supabaseAdmin();
  const list = nums.join(",");
  const used = new Map<string, string>();
  const o = await sb.from("orders").select("order_ref, tracking_number, econt_shipment_number").or(`tracking_number.in.(${list}),econt_shipment_number.in.(${list})`);
  const s = await sb.from("order_shipments").select("order_id, tracking_number, econt_shipment_number").or(`tracking_number.in.(${list}),econt_shipment_number.in.(${list})`);
  if (o.error || s.error) throw new Error(o.error?.message ?? s.error?.message);
  for (const r of o.data ?? []) for (const n of [r.tracking_number, r.econt_shipment_number]) if (n) used.set(String(n).replace(/\D/g, ""), `поръчка ${r.order_ref}`);
  for (const r of s.data ?? []) for (const n of [r.tracking_number, r.econt_shipment_number]) if (n) used.set(String(n).replace(/\D/g, ""), used.get(String(n).replace(/\D/g, "")) ?? `пратка на поръчка #${r.order_id}`);
  const st = await getRawStatuses(nums, "lorenzo-ricci");
  return nums.map((n) => {
    const x = st.get(n) as { sendTime?: number | null; shortDeliveryStatus?: string | null } | undefined;
    const why = used.has(n) ? `закачена в панела (${used.get(n)})` : !x ? "Еконт не я намира" : x.sendTime != null ? `приета от Еконт (${x.shortDeliveryStatus})` : !/awaiting|очаква/i.test(String(x.shortDeliveryStatus ?? "")) ? `статус ${x.shortDeliveryStatus}` : null;
    return { n, status: x?.shortDeliveryStatus ?? null, ok: !why, why };
  });
}

export async function POST(req: NextRequest) {
  if (!(await authorized(req.headers.get("authorization")))) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const b = (await req.json().catch(() => ({}))) as { action?: string; numbers?: unknown; day?: string; phones?: unknown; confirm?: boolean; events?: boolean; text?: string };
  const json = (x: unknown, status = 200) => NextResponse.json(x, { status, headers: { "Cache-Control": "no-store" } });
  try {
    switch (b.action) {
      case "st": return json(await statuses(numsOf(b.numbers)));
      case "scan": {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.day))) return json({ error: "day" }, 400);
        const cores = (Array.isArray(b.phones) ? b.phones : String(b.phones ?? "").split(",")).map((x) => String(x).replace(/\D/g, "").slice(-8)).filter((x) => x.length === 8).slice(0, 60);
        return json(await scanDay(String(b.day), cores));
      }
      case "probe": {   // what the guard concludes from Econt for these waybills (read only)
        const m = await getRawStatuses(numsOf(b.numbers), "lorenzo-ricci");
        return json(numsOf(b.numbers).map((n) => { const r = m.get(n); if (!r) return { n, found: false }; const g = toStatus(r); return { n, status: g, pickupInfo: pickupInfoOf(g.pickup ?? null), ...(b.events ? { receiverOfficeCode: r.receiverOfficeCode ?? null, events: (r.trackingEvents ?? []).slice(-6).map((e) => ({ t: e.destinationType, o: e.officeCode ?? null, at: e.time })) } : {}) }; }));
      }
      case "dry": return json(await runShipmentGuard(supabaseAdmin(), "dry"));
      case "reminders": return json(await sendReminders(supabaseAdmin(), { dry: true }));
      case "refresh": return json(await runShipmentGuard(supabaseAdmin(), "refresh"));
      case "annul": {
        const res = await annulCheck(numsOf(b.numbers));
        if (!b.confirm) return json(res);
        const auth = getEcontAuth("lorenzo-ricci");
        const out = [];
        for (const r of res) {
          if (!r.ok) { out.push({ ...r, annulled: false }); continue; }
          try {
            const x = await fetch(DELETE_URL, { method: "POST", headers: { "Content-Type": "application/json", Authorization: auth.header }, body: JSON.stringify({ shipmentNumbers: [r.n] }), cache: "no-store", signal: AbortSignal.timeout(25_000) });
            const d = (await x.json().catch(() => null)) as { results?: { shipmentNum?: string; error?: { message?: string } | null }[]; message?: string } | null;
            const one = d?.results?.find((y) => String(y.shipmentNum) === r.n) ?? d?.results?.[0];
            out.push({ ...r, annulled: !!one && !one.error, error: one?.error?.message ?? (one ? null : String(d?.message ?? `HTTP ${x.status}`)) });
          } catch (e) { out.push({ ...r, annulled: false, error: e instanceof Error ? e.message : String(e) }); }
        }
        console.log("[technik] annul", JSON.stringify(out.map((o) => ({ n: o.n, annulled: o.annulled, why: o.why }))));
        return json(out);
      }
      case "report": {
        const text = String(b.text ?? "").trim().slice(0, 3500);
        if (!text) return json({ error: "text" }, 400);
        return json(await sendTelegram(text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")));
      }
      default: return json({ error: "action: st | scan | dry | refresh | annul | report" }, 400);
    }
  } catch (e) { return json({ error: e instanceof Error ? e.message : String(e) }, 500); }
}
