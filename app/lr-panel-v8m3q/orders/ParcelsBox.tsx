"use client";
// "Пратки" on the owner's order card (01.12.2026): every parcel of the order (lib/shipments.ts) with whose it is (Коко / Деивид), its
// lines, its cash-on-delivery amount, its status and number, and the actions of ONE parcel: its Econt label (create / print / cancel),
// a typed waybill, cancel this parcel only, returned, received back. One-parcel orders show the same box with one row.
import { useState, useTransition } from "react";
import type { AdminOrder, ParcelView } from "@/lib/orders";
import { createParcelLabel, cancelParcelLabel, parcelPdf } from "./label-actions";
import { shipParcel, cancelParcel, markParcelReturned, markParcelRestocked } from "./actions";

const WHO: Record<string, string> = { fulfillment: "Коко · Княжево", partner: "Деивид · Ракитово" };
const STATUS: Record<string, { t: string; fg: string }> = {
  pending: { t: "за изпращане", fg: "#FAC775" }, shipped: { t: "изпратена", fg: "#5DCAA5" }, delivered: { t: "доставена", fg: "#85B7EB" },
  cancelled: { t: "отказана", fg: "#F09595" }, returning: { t: "връща се", fg: "#F0997B" }, returned: { t: "върната", fg: "#F0997B" }, restocked: { t: "върната · в склада", fg: "#F0997B" },
};
const LABEL: Record<string, string> = { none: "без товарителница", pending: "товарителница: създава се…", created: "товарителница", error: "грешка в товарителницата", cancelled: "товарителницата е анулирана" };
const btn = (c: string): React.CSSProperties => ({ border: `0.5px solid ${c}`, color: c, background: "transparent", fontSize: 12, padding: "5px 10px", borderRadius: 8, cursor: "pointer" });

function Parcel({ p, order, mode, onNotice }: { p: ParcelView; order: AdminOrder; mode: "off" | "demo" | "live"; onNotice?: (m: string) => void }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState("");
  const [awb, setAwb] = useState("");
  const st = STATUS[p.status] ?? STATUS.pending;
  const ls = p.econt_label_status ?? "none";
  const confirmed = order.status === "confirmed";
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
        <b style={{ fontSize: 12 }}>{WHO[p.ship_group] ?? p.ship_group}</b>
        <span style={{ fontSize: 11, color: st.fg }}>● {st.t}{p.return_kind ? ` (${p.return_kind === "uncollected" ? "непотърсена" : p.return_kind === "refused" ? "отказана при доставка" : p.return_kind})` : ""}</span>
        <span style={{ fontSize: 12, marginLeft: "auto", color: "#fff" }}>{p.paid ? "платено с карта" : `НП €${p.cod_amount.toFixed(2)}`}{p.shipping_amount > 0 ? ` (вкл. доставка €${p.shipping_amount.toFixed(2)})` : ""}</span>
      </div>
      <div style={{ fontSize: 12, color: "rgba(255,255,255,0.7)" }}>{p.items.map((l) => `${String(l.name ?? l.slug ?? "").replace(/^ПОДАРЪК:\s*/, "🎁 ")}${Number(l.quantity ?? l.qty ?? 1) > 1 ? ` ×${l.quantity ?? l.qty}` : ""}`).join(" · ") || "—"}</div>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", fontSize: 12 }}>
        {p.tracking_number ? <span style={{ fontFamily: "monospace" }}>№ {p.tracking_number}</span> : mode !== "off" ? <span style={{ color: ls === "error" || ls === "cancelled" ? "#F09595" : "rgba(255,255,255,0.5)" }}>{LABEL[ls]}{p.econt_shipment_number && ls === "created" ? ` ${p.econt_shipment_number}` : ""}{p.econt_label_account === "demo" ? " (DEMO)" : ""}</span> : null}
        {mode !== "off" && ls === "created" && <button disabled={pending} onClick={() => run(() => parcelPdf(p.id), true)} style={btn("#97C459")}>Печат PDF</button>}
        {mode !== "off" && confirmed && p.status === "pending" && (ls === "none" || ls === "error" || ls === "cancelled") && <button disabled={pending} onClick={() => run(() => createParcelLabel(p.id, ls === "error"))} style={btn("#fff")}>{ls === "none" ? "Създай товарителница" : "Създай отново"}</button>}
        {mode !== "off" && confirmed && p.status === "pending" && ls === "created" && <button disabled={pending} onClick={() => { if (confirm(`Анулирай товарителница ${p.econt_shipment_number}?`)) run(() => cancelParcelLabel(p.id)); }} style={btn("rgba(255,255,255,0.5)")}>Анулирай</button>}
      </div>
      {p.econt_label_error && ls === "error" && <div style={{ fontSize: 12, color: "#F09595" }}>{p.econt_label_error}</div>}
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
          {p.status === "returning" && <button disabled={pending} onClick={() => run(() => markParcelRestocked(p.id))} style={btn("#F0997B")}>Взех пратката (в склада)</button>}
        </div>
      )}
      {msg && <div style={{ fontSize: 12, color: "rgba(255,255,255,0.7)" }}>{msg}</div>}
    </div>
  );
}

export function ParcelsBox({ order, mode, onNotice }: { order: AdminOrder; mode: "off" | "demo" | "live"; onNotice?: (m: string) => void }) {
  const parcels = order.shipments ?? [];
  if (!parcels.length) return null;
  return (
    <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 6 }} data-testid="parcels-box">
      <span style={{ color: "rgba(255,255,255,0.45)", fontSize: 10, letterSpacing: "0.16em", textTransform: "uppercase" }}>
        {parcels.length > 1 ? "Пратки · смесена поръчка (2 отделни пратки)" : "Пратка"}
      </span>
      {parcels.map((p) => <Parcel key={p.id} p={p} order={order} mode={mode} onNotice={onNotice} />)}
    </div>
  );
}
