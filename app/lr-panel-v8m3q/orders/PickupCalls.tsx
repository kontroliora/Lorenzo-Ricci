"use client";
// "Звънни: чакат в Еконт" (owner 07.12.2026): its OWN block at the top of the board, not inside "За обаждане" (that one is full).
// Only the parcels on their 3rd or 5th day at the customer's Econt office: the two days to phone the customer to collect it.
// Owner: every parcel; Коко / Деивид: only HIS parcels (the page set o.pickups per group). Nothing is recorded: tomorrow the day
// moves on and the parcel leaves the block by itself. "Отвори" puts the order number in the search to see the whole card.
import { useState } from "react";
import type { AdminOrder } from "@/lib/orders";
import { CallButton } from "./CallUi";

export const PICKUP_CALL_DAYS = [3, 5] as const;

export type PickupCall = { order: AdminOrder; day: number; office: string; returnsInDays: number };

/** The parcels to phone about today: day 3 or day 5 at the office (one row per order, its latest-waiting parcel). */
export function pickupCallsOf(orders: AdminOrder[]): PickupCall[] {
  const out: PickupCall[] = [];
  for (const o of orders) {
    const due = (o.pickups ?? []).filter((p) => (PICKUP_CALL_DAYS as readonly number[]).includes(p.info.day));
    if (!due.length) continue;
    const p = due.reduce((a, b) => (b.info.day > a.info.day ? b : a));
    out.push({ order: o, day: p.info.day, office: p.info.office, returnsInDays: p.info.returnsInDays });
  }
  return out.sort((a, b) => b.day - a.day || Date.parse(String(a.order.created_at)) - Date.parse(String(b.order.created_at)));
}

const FIRST = 6;   // visible at once (day 5 first); the rest behind "Покажи всички" so the board stays usable

export function PickupCalls({ calls, onOpen }: { calls: PickupCall[]; onOpen: (ref: string) => void }) {
  const [all, setAll] = useState(false);
  if (!calls.length) return null;
  const shown = all ? calls : calls.slice(0, FIRST);
  const groups = [5, 3].map((d) => ({ day: d, total: calls.filter((c) => c.day === d).length, rows: shown.filter((c) => c.day === d) })).filter((g) => g.rows.length);
  return (
    <section data-testid="pickup-calls" className="max-w-5xl mx-auto px-4 sm:px-6 pt-4">
      <div style={{ border: "1px solid rgba(240,153,123,0.55)", background: "rgba(240,153,123,0.08)", borderRadius: 12, padding: "12px 14px" }}>
        <p style={{ color: "#F0997B", fontSize: 15, fontWeight: 600, margin: 0 }}>📦 Звънни: пратки чакат в Еконт · {calls.length}</p>
        <p style={{ color: "rgba(255,255,255,0.55)", fontSize: 12, margin: "4px 0 0" }}>
          3-ти и 5-ти ден в офиса. Звънни на клиента да си я вземе: Еконт я пази ~9 дни, после я връща. Утре пратката излиза от тук сама.
        </p>
        {groups.map((g) => (
          <div key={g.day} style={{ marginTop: 10 }}>
            <p style={{ color: g.day === 5 ? "#F09595" : "#FAC775", fontSize: 12, fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase", margin: "0 0 4px" }}>
              {g.day}-ти ден{g.day === 5 ? " · последно обаждане" : ""} · {g.total}
            </p>
            <div className="flex flex-col gap-2">
              {g.rows.map((c) => (
                <div key={c.order.id} style={{ background: "rgba(255,255,255,0.04)", border: "0.5px solid rgba(255,255,255,0.1)", borderRadius: 10, padding: "8px 12px" }}>
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div style={{ minWidth: 0 }}>
                      <p style={{ color: "#fff", fontSize: 14, margin: 0 }}>{c.order.name || "-"} <span style={{ color: "rgba(255,255,255,0.4)", fontSize: 12 }}>· {c.order.order_ref}</span></p>
                      <p style={{ color: "rgba(255,255,255,0.55)", fontSize: 12, margin: "2px 0 0" }}>
                        {c.office} · {c.returnsInDays > 0 ? `връща се след ~${c.returnsInDays} ${c.returnsInDays === 1 ? "ден" : "дни"}` : "връща се всеки момент"}
                      </p>
                    </div>
                    <button type="button" onClick={() => onOpen(String(c.order.order_ref ?? ""))}
                      style={{ background: "none", border: "0.5px solid rgba(255,255,255,0.25)", color: "rgba(255,255,255,0.75)", borderRadius: 8, padding: "4px 10px", fontSize: 12, cursor: "pointer" }}>
                      Отвори
                    </button>
                  </div>
                  <CallButton phone={c.order.phone} prominent />
                </div>
              ))}
            </div>
          </div>
        ))}
        {calls.length > FIRST && (
          <button type="button" onClick={() => setAll((v) => !v)}
            style={{ marginTop: 10, background: "none", border: "none", color: "#F0997B", fontSize: 13, cursor: "pointer", padding: 0, textDecoration: "underline" }}>
            {all ? "Скрий" : `Покажи всички (${calls.length})`}
          </button>
        )}
      </div>
    </section>
  );
}
