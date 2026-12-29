"use client";
// "Пратки" on the owner's order card (01.12.2026): every parcel of the order (lib/shipments.ts) with whose it is (Коко / Деивид), its
// lines, its cash-on-delivery amount, its status and number, and the actions of ONE parcel: its Econt label (create / print / cancel),
// a typed waybill, cancel this parcel only, returned, received back. One-parcel orders show the same box with one row.
import { BUILD_ID } from "@/lib/build-version";
import { useState, useTransition } from "react";
import type { AdminOrder, ParcelView } from "@/lib/orders";
import { createParcelLabel, cancelParcelLabel, parcelPdf, setParcelOffice, officeChoices } from "./label-actions";
import { shipParcel, cancelParcel, markParcelReturned, decideParcelReturn } from "./actions";
import { mixedInfo } from "@/lib/mixed-view";
import { NO_TEST_OFFICE } from "@/lib/econt-address";
import { MixedBlock } from "@/components/ship/MixedBlock";

const WHO: Record<string, string> = { fulfillment: "Коко · Княжево", partner: "Деивид · Ракитово" };
const STATUS: Record<string, { t: string; fg: string }> = {
  pending: { t: "за изпращане", fg: "#FAC775" }, shipped: { t: "изпратена", fg: "#5DCAA5" }, delivered: { t: "доставена", fg: "#85B7EB" },
  cancelled: { t: "отказана", fg: "#F09595" }, returning: { t: "връща се", fg: "#F0997B" }, returned: { t: "върната", fg: "#F0997B" }, restocked: { t: "върната · в склада", fg: "#F0997B" },
};
const LABEL: Record<string, string> = { none: "без товарителница", pending: "товарителница: създава се…", created: "товарителница", error: "грешка в товарителницата", cancelled: "товарителницата е анулирана" };
const btn = (c: string): React.CSSProperties => ({ border: `0.5px solid ${c}`, color: c, background: "transparent", fontSize: 12, padding: "5px 10px", borderRadius: 8, cursor: "pointer" });

// A label error that is about the SETUP (Econt login, env names like ECONT_USER ...) is the owner's business: Коко / Деивид get a plain line.
const TECH_ERR = /[A-Z][A-Z0-9]*_[A-Z0-9_]{3,}|достъп|акаунт|профил на подател|ECONT_LABELS_MODE|HTTP \d{3}|Неочаквана грешка/i;
const errFor = (err: string, owner: boolean) => (owner || !TECH_ERR.test(err) ? err : "проблем с настройките на Еконт - кажи на Давид.");

// owner: everything as it was. Коко / Деивид (staff): whose parcel (name + office) only on a MIXED order; no DEMO / setup details.
function Parcel({ p, order, mode, onNotice, owner, showWho }: { p: ParcelView; order: AdminOrder; mode: "off" | "demo" | "live"; onNotice?: (m: string) => void; owner: boolean; showWho: boolean }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState("");
  const [awb, setAwb] = useState("");
  const [offices, setOffices] = useState<{ c: string; n: string; a: string }[] | null>(null);
  const [filter, setFilter] = useState("");
  const [pick, setPick] = useState("");
  const st = STATUS[p.status] ?? STATUS.pending;
  const ls = p.econt_label_status ?? "none";
  const confirmed = order.status === "confirmed";
  const err = p.econt_label_error ?? "";
  // the customer's office was not recognised, or is another courier's (Speedy...): pick an Econt office, then "Опитай пак"
  const officePick = ls === "error" && (/Офисът не е разпознат|друг куриер|Липсва офис на Еконт/.test(err) || NO_TEST_OFFICE.test(err));
  // Econt did not answer while creating: the label may exist there. Only after a look in Econt, and only after 5 minutes.
  const unsure = ls === "pending" && /може вече да е създадена/.test(err);
  const shown = offices?.filter((o) => !filter || `${o.n} ${o.a} ${o.c}`.toLowerCase().includes(filter.toLowerCase())).slice(0, 60) ?? [];
  const run = (fn: () => Promise<string | null | { ok: boolean; message?: string; url?: string }>, pdf = false) => start(async () => {
    setMsg("");
    const win = pdf ? window.open("about:blank", "_blank") : null;
    const r = await fn().catch((e) => (e instanceof Error ? e.message : "Грешка"));
    if (r && typeof r === "object") {
      if (pdf && r.ok && r.url) { if (win) win.location.href = r.url; else window.open(r.url, "_blank"); } else win?.close();
      if (r.message) { setMsg(r.message); if (!r.ok) onNotice?.(`${order.order_ref}: ${r.message}`); }
    } else { win?.close(); if (r) { setMsg(r); onNotice?.(`${order.order_ref}: ${r}`); } }
  });
  return (
    <div data-testid={`parcel-${p.ship_group}`} style={{ border: "0.5px solid rgba(255,255,255,0.14)", borderRadius: 8, padding: "9px 11px", display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        {showWho && <b style={{ fontSize: 12 }}>{WHO[p.ship_group] ?? p.ship_group}</b>}
        <span style={{ fontSize: 11, color: st.fg }}>● {st.t}{p.return_kind ? ` (${p.return_kind === "uncollected" ? "непотърсена" : p.return_kind === "refused" ? "отказана при доставка" : p.return_kind})` : ""}</span>
        <span style={{ fontSize: 12, marginLeft: "auto", color: "#fff" }}>{p.paid ? "платено с карта" : (order as { source_site?: string | null }).source_site !== "chronobg" && p.shipping_amount > 0
          // Lorenzo Ricci (02.12.2026): the waybill collects the goods; the customer pays the delivery to Econt
          ? `НП €${Math.max(0, p.cod_amount - p.shipping_amount).toFixed(2)} + доставката (плаща я клиентът в Еконт)`
          : `НП €${p.cod_amount.toFixed(2)}${p.mixed && (Number(order.shipping_cost) || 0) > 0 ? " · доставката за наша сметка" : ""}`}{p.paid && p.shipping_amount > 0 ? ` (вкл. доставка €${p.shipping_amount.toFixed(2)})` : ""}</span>
      </div>
      <div style={{ fontSize: 12, color: "rgba(255,255,255,0.7)" }}>{p.items.map((l) => `${String(l.name ?? l.slug ?? "").replace(/^ПОДАРЪК:\s*/, "🎁 ")}${Number(l.quantity ?? l.qty ?? 1) > 1 ? ` ×${l.quantity ?? l.qty}` : ""}`).join(" · ") || "—"}</div>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", fontSize: 12 }}>
        {p.tracking_number ? <span style={{ fontFamily: "monospace" }}>№ {p.tracking_number}</span> : mode !== "off" ? <span style={{ color: ls === "error" || ls === "cancelled" ? "#F09595" : "rgba(255,255,255,0.5)" }}>{LABEL[ls]}{p.econt_shipment_number && ls === "created" ? ` ${p.econt_shipment_number}` : ""}{owner && p.econt_label_account === "demo" ? " (DEMO)" : ""}</span> : null}
        {mode !== "off" && ls === "created" && <button disabled={pending} onClick={() => run(() => parcelPdf(p.id), true)} style={btn("#97C459")}>Печат PDF</button>}
        {mode !== "off" && confirmed && p.status === "pending" && (ls === "none" || ls === "error" || ls === "cancelled") && !officePick && <button disabled={pending} onClick={() => run(() => createParcelLabel(p.id, ls === "error", BUILD_ID))} style={btn("#fff")}>{ls === "none" ? "Създай товарителница" : ls === "error" ? "Опитай пак" : "Създай отново"}</button>}
        {mode !== "off" && confirmed && p.status === "pending" && unsure && <button disabled={pending} title="Само след като провериш в Еконт, че я няма" onClick={() => { if (confirm("Провери ли в Еконт, че товарителницата НЕ е създадена? Иначе ще има две.")) run(() => createParcelLabel(p.id, true, BUILD_ID)); }} style={btn("rgba(255,255,255,0.5)")}>Създай отново</button>}
        {mode !== "off" && confirmed && p.status === "pending" && ls === "created" && <button disabled={pending} onClick={() => { if (confirm(`Анулирай товарителница ${p.econt_shipment_number}?`)) run(() => cancelParcelLabel(p.id)); }} style={btn("rgba(255,255,255,0.5)")}>Анулирай</button>}
      </div>
      {err && (ls === "error" || unsure) && <div data-testid="parcel-label-error" style={{ fontSize: 12, color: "#F09595", fontWeight: 600 }}>Товарителницата не е създадена: {errFor(err, owner)}</div>}
      {err && ls === "created" && <div style={{ fontSize: 12, color: "#F09595" }}>{errFor(err, owner)}</div>}
      {mode !== "off" && officePick && confirmed && p.status === "pending" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {!offices ? (
            <button disabled={pending} onClick={() => start(async () => setOffices(await officeChoices(order.city ?? null)))} style={{ ...btn("#fff"), alignSelf: "flex-start" }}>Избери офис на Еконт</button>
          ) : (
            <>
              <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Търси офис (име, адрес, код)" style={{ background: "rgba(255,255,255,0.05)", border: "0.5px solid rgba(255,255,255,0.2)", color: "#fff", borderRadius: 8, padding: "5px 9px", fontSize: 12 }} />
              <select value={pick} onChange={(e) => setPick(e.target.value)} style={{ background: "#0a0e1f", border: "0.5px solid rgba(255,255,255,0.2)", color: "#fff", borderRadius: 8, padding: "5px 9px", fontSize: 12 }}>
                <option value="">— избери офис ({shown.length}) —</option>
                {shown.map((o) => <option key={o.c} value={o.c}>{o.n} ({o.c}) · {o.a}</option>)}
              </select>
              <button disabled={pending || !pick} onClick={() => run(() => setParcelOffice(p.id, pick))} style={{ ...btn("#97C459"), alignSelf: "flex-start" }}>Запази офиса и Опитай пак</button>
            </>
          )}
        </div>
      )}
      {p.mixed && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          {confirmed && p.status === "pending" && (
            <>
              <input value={awb} onChange={(e) => setAwb(e.target.value)} placeholder="Тракинг № на тази пратка" style={{ background: "rgba(255,255,255,0.05)", border: "0.5px solid rgba(255,255,255,0.2)", color: "#fff", borderRadius: 8, padding: "5px 9px", fontSize: 12, width: 170 }} />
              <button disabled={pending || !awb.trim()} onClick={() => run(() => shipParcel(p.id, awb))} style={btn("#5DCAA5")}>Изпратена</button>
              <button disabled={pending} onClick={() => { if (confirm("Откажи само тази пратка? Артикулите ѝ се връщат в наличността.")) run(() => cancelParcel(p.id)); }} style={btn("#F09595")}>Откажи пратката</button>
            </>
          )}
          {(p.status === "shipped" || p.status === "delivered") && <button disabled={pending} onClick={() => run(() => markParcelReturned(p.id))} style={btn("#F0997B")}>Върната</button>}
          {p.status === "returning" && (
            <>
              {p.return_received_at && <span style={{ fontSize: 12, color: "#FAC775" }}>📦 Върната — чака проверка</span>}
              <button disabled={pending} onClick={() => { if (confirm("Стоката е проверена и цяла: връщам я в наличност?")) run(() => decideParcelReturn(p.id, "shelf")); }} style={btn("#97C459")}>На рафта</button>
              <button disabled={pending} onClick={() => { if (confirm("Брак: стоката НЕ се връща в наличност. Сигурен ли си?")) run(() => decideParcelReturn(p.id, "scrap")); }} style={btn("#F09595")}>Брак</button>
            </>
          )}
          {p.status === "restocked" && p.return_decision && <span style={{ fontSize: 12, color: p.return_decision === "scrap" ? "#F09595" : "#97C459" }}>{p.return_decision === "scrap" ? "Брак" : "На рафта"}</span>}
        </div>
      )}
      {msg && <div style={{ fontSize: 12, color: "rgba(255,255,255,0.7)" }}>{msg}</div>}
    </div>
  );
}

export function ParcelsBox({ order, mode, onNotice, role, staffGroup = null }: { order: AdminOrder; mode: "off" | "demo" | "live"; onNotice?: (m: string) => void; role?: string; staffGroup?: "koko" | "womens_jewelry" | null }) {
  const staff = role === "fulfillment";
  const parcels = order.shipments ?? [];
  if (!parcels.length) return null;
  // "СМЕСЕНА · 2 пратки" (owner, 02.12.2026): Коко / Деивид read "Ти пращаш" + "Другата пратка"; the owner one line per parcel
  const viewer = staff ? (staffGroup === "womens_jewelry" ? "partner" : "fulfillment") : null;
  const mixed = parcels.length > 1 ? mixedInfo(parcels as never, viewer, { card: parcels.some((p) => p.paid), fee: Math.min(Number(order.total) || 0, Number(order.shipping_cost) || 0) }) : null;
  return (
    <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 6 }} data-testid="parcels-box">
      {mixed ? <MixedBlock info={mixed} dark /> : (
        <span style={{ color: "rgba(255,255,255,0.45)", fontSize: 10, letterSpacing: "0.16em", textTransform: "uppercase" }}>Пратка</span>
      )}
      {parcels.map((p) => <Parcel key={p.id} p={p} order={order} mode={mode} onNotice={onNotice} owner={role === "owner"} showWho={!staff || parcels.length > 1} />)}
    </div>
  );
}
