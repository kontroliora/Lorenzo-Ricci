"use client";
// "Непотърсени" (owner 08.12.2026): its own tab - parcels waiting at the customer's Econt office from day 3. Day 5+ = СПЕШНИ (red, on
// top). Each parcel: the counter "Обаждане 0/2 · днес" / "1/2 · следващо на 08.12" / "2/2 · направено" / "Последен шанс: връща се утре",
// "📞 Звънни" and "Звъннах" with the result (Ще я вземе - кога / Не вдига / Отказва / Друго). Rules: lib/pickup-calls.ts.
// Owner: every parcel; Коко / Деивид: only theirs (the page set o.pickups per group).
import { useState, useTransition } from "react";
import type { AdminOrder } from "@/lib/orders";
import { pickupPlan, addDays, sofiaDay, PICKUP_URGENT_DAY, type PickupLog, type PickupOutcome, type PickupPlan } from "@/lib/pickup-calls";
import { CallButton } from "./CallUi";
import { recordPickupCallAction } from "./pickup-actions";

type Pickup = NonNullable<AdminOrder["pickups"]>[number];
export type PickupRow = { order: AdminOrder; p: Pickup };

/** Every waiting parcel of these orders, СПЕШНИ (day 5+) first, the longest waiting on top. */
export function pickupRowsOf(orders: AdminOrder[]): PickupRow[] {
  return orders.flatMap((o) => (o.pickups ?? []).map((p) => ({ order: o, p })))
    .sort((a, b) => Number(b.p.info.day >= PICKUP_URGENT_DAY) - Number(a.p.info.day >= PICKUP_URGENT_DAY) || b.p.info.day - a.p.info.day);
}
/** "8 · 3 спешни" for the tab. */
export function pickupCount(rows: PickupRow[]): string {
  const urgent = rows.filter((r) => r.p.info.day >= PICKUP_URGENT_DAY).length;
  return urgent ? `${rows.length} · ${urgent} спешни` : `${rows.length}`;
}

export function PickupPanel({ rows, now, onOpen }: { rows: PickupRow[]; now: number; onOpen: (ref: string) => void }) {
  if (!rows.length) return <p className="text-white/40 text-sm text-center py-12">Няма пратки, които чакат в офис на Еконт от 3+ дни.</p>;
  return (
    <div className="flex flex-col gap-3" data-testid="pickup-panel">
      {rows.map((r) => <PickupCard key={`${r.order.id}:${r.p.awb ?? r.p.group}`} row={r} now={now} onOpen={onOpen} />)}
    </div>
  );
}

const pill = (bg: string, fg: string, border?: string): React.CSSProperties => ({ display: "inline-block", background: bg, color: fg, border: border ? `1px solid ${border}` : "none", borderRadius: 8, padding: "4px 10px", fontSize: 13, fontWeight: 700 });
const btn = (color: string, filled = false): React.CSSProperties => ({ background: filled ? color : "transparent", color: filled ? "#0a0e1f" : color, border: `1px solid ${color}`, borderRadius: 9, padding: "7px 12px", fontSize: 13, fontWeight: 600, cursor: "pointer" });

function PickupCard({ row, now, onOpen }: { row: PickupRow; now: number; onOpen: (ref: string) => void }) {
  const { order: o, p } = row;
  const [log, setLog] = useState<PickupLog>(p.log ?? { calls: [] });
  const [open, setOpen] = useState(false);
  const [take, setTake] = useState<string>("");
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();
  const plan: PickupPlan = pickupPlan(Date.parse(p.info.since), log, now);
  const urgent = p.info.day >= PICKUP_URGENT_DAY;
  const callNo = Math.min(plan.made + 1, 2);
  const back = p.info.returnsInDays > 0 ? `връща се след ~${p.info.returnsInDays} ${p.info.returnsInDays === 1 ? "ден" : "дни"}` : "връща се всеки момент";
  const today = sofiaDay(now);

  const save = (outcome: PickupOutcome, takeDay?: string) => start(async () => {
    setMsg("");
    if (!p.awb) { setMsg("Няма номер на пратката."); return; }
    const r = await recordPickupCallAction({ orderId: o.id, awb: p.awb, outcome, takeDay: takeDay ?? null, note: outcome === "other" ? note : null });
    setMsg(r.message);
    if (r.ok) {
      setLog((l) => ({ calls: [...l.calls, { at: new Date().toISOString(), by: "", outcome, takeDay: takeDay ?? null, note: outcome === "other" ? note : null }] }));
      setOpen(false); setTake(""); setNote("");
    }
  });

  return (
    <div data-testid="pickup-card" data-urgent={urgent ? "1" : undefined} style={{ background: urgent ? "rgba(163,45,45,0.14)" : "rgba(240,153,123,0.07)", border: `1px solid ${urgent ? "#E24B4A" : "rgba(240,153,123,0.55)"}`, borderRadius: 12, padding: "12px 14px" }}>
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div style={{ minWidth: 0 }}>
          <p style={{ color: "#fff", fontSize: 15, fontWeight: 600, margin: 0 }}>{o.name || "-"} <span style={{ color: "rgba(255,255,255,0.4)", fontSize: 12, fontWeight: 400 }}>· {o.order_ref}{p.awb ? ` · ${p.awb}` : ""}</span></p>
          <p style={{ color: "rgba(255,255,255,0.6)", fontSize: 12.5, margin: "2px 0 0" }}>{p.info.office}</p>
        </div>
        <button type="button" onClick={() => onOpen(String(o.order_ref ?? ""))} style={{ background: "none", border: "0.5px solid rgba(255,255,255,0.25)", color: "rgba(255,255,255,0.75)", borderRadius: 8, padding: "4px 10px", fontSize: 12, cursor: "pointer" }}>Отвори</button>
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 8 }}>
        <span data-testid="pickup-day" style={urgent ? pill("#A32D2D", "#fff") : pill("rgba(240,153,123,0.18)", "#F0997B", "#F0997B")}>
          {urgent ? `Ден ${p.info.day} · спешно · звънни ${callNo}/2 · ${back}` : `Ден ${p.info.day} в офиса · звънни ${callNo}/2`}
        </span>
        <span data-testid="pickup-counter" style={plan.refused ? pill("#7a1410", "#fff") : plan.dueToday ? pill("#FAC775", "#1a1300") : pill("rgba(255,255,255,0.08)", "rgba(255,255,255,0.8)", "rgba(255,255,255,0.25)")}>
          {plan.label}
        </span>
      </div>
      {log.calls.length > 0 && (
        <p style={{ color: "rgba(255,255,255,0.5)", fontSize: 12, margin: "6px 0 0" }}>
          Последно: {new Date(log.calls[log.calls.length - 1].at).toLocaleString("bg-BG", { timeZone: "Europe/Sofia", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
          {log.calls[log.calls.length - 1].by ? ` · ${log.calls[log.calls.length - 1].by}` : ""} · {outcomeLine(log.calls[log.calls.length - 1], today)}
        </p>
      )}
      {!plan.refused && (
        <div style={{ marginTop: 8 }}>
          <CallButton phone={o.phone} prominent />
          {!open ? (
            <button type="button" data-testid="pickup-called" disabled={pending} onClick={() => setOpen(true)} style={{ ...btn("#97C459", true), marginTop: 8 }}>✓ Звъннах</button>
          ) : (
            <div data-form-open="1" style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 8, background: "rgba(255,255,255,0.04)", borderRadius: 10, padding: 10 }}>
              <span style={{ color: "rgba(255,255,255,0.7)", fontSize: 12 }}>Какво каза клиентът?</span>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                <span style={{ color: "#C0DD97", fontSize: 13 }}>Ще я вземе:</span>
                <button type="button" disabled={pending} onClick={() => save("will_take", today)} style={btn("#97C459")}>днес</button>
                <button type="button" disabled={pending} onClick={() => save("will_take", addDays(today, 1))} style={btn("#97C459")}>утре</button>
                <input type="date" value={take} min={today} onChange={(e) => setTake(e.target.value)} style={{ background: "rgba(255,255,255,0.06)", border: "0.5px solid rgba(255,255,255,0.25)", borderRadius: 8, color: "#fff", padding: "5px 8px", fontSize: 13 }} />
                {take && <button type="button" disabled={pending} onClick={() => save("will_take", take)} style={btn("#97C459", true)}>запази датата</button>}
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button type="button" disabled={pending} onClick={() => save("no_answer")} style={btn("#FAC775")}>Не вдига</button>
                <button type="button" disabled={pending} onClick={() => { if (window.confirm("Клиентът отказва да вземе пратката? Давид ще реши какво правим.")) save("refuses"); }} style={btn("#F09595")}>Отказва</button>
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Друго: бележка" style={{ flex: 1, minWidth: 160, background: "rgba(255,255,255,0.06)", border: "0.5px solid rgba(255,255,255,0.25)", borderRadius: 8, color: "#fff", padding: "6px 8px", fontSize: 13 }} />
                <button type="button" disabled={pending || !note.trim()} onClick={() => save("other")} style={btn("rgba(255,255,255,0.8)")}>Запази</button>
                <button type="button" disabled={pending} onClick={() => setOpen(false)} style={{ background: "none", border: "none", color: "rgba(255,255,255,0.5)", fontSize: 12, cursor: "pointer" }}>← назад</button>
              </div>
            </div>
          )}
        </div>
      )}
      {msg && <p style={{ color: "rgba(255,255,255,0.7)", fontSize: 12.5, margin: "6px 0 0" }}>{msg}</p>}
    </div>
  );
}

function outcomeLine(c: { outcome: PickupOutcome; takeDay?: string | null; note?: string | null }, today: string): string {
  if (c.outcome === "will_take") return `ще я вземе ${c.takeDay === today ? "днес" : c.takeDay === addDays(today, 1) ? "утре" : c.takeDay ? `на ${c.takeDay.slice(8, 10)}.${c.takeDay.slice(5, 7)}` : ""}`;
  if (c.outcome === "no_answer") return "не вдига";
  if (c.outcome === "refuses") return "отказва";
  return `друго${c.note ? `: ${c.note}` : ""}`;
}
