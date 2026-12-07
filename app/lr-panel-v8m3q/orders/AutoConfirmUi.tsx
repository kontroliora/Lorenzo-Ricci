"use client";
// Авто-потвърждение (owner 07.12.2026): the badge on the order card - "Авто ✓ · 0 доклада", "Чака авто · 37 мин" + "Спри авто",
// "Ръчно – причина", "Проверява се…", "Стара – ръчно". Words and rules: lib/auto-confirm-rules.ts.
import { useState, useTransition } from "react";
import type { AdminOrder } from "@/lib/orders";
import { autoBadge, autoBadgeText } from "@/lib/auto-confirm-rules";
import { stopAutoConfirmAction } from "./actions";

const STYLE: Record<string, React.CSSProperties> = {
  done:     { background: "rgba(151,196,89,0.16)", border: "0.5px solid #97C459", color: "#C0DD97" },
  pending:  { background: "rgba(151,196,89,0.10)", border: "0.5px dashed #97C459", color: "#C0DD97" },
  manual:   { background: "rgba(250,199,117,0.12)", border: "0.5px solid #FAC775", color: "#FAC775" },
  checking: { background: "rgba(255,255,255,0.06)", border: "0.5px solid rgba(255,255,255,0.25)", color: "rgba(255,255,255,0.7)" },
  old:      { background: "rgba(255,255,255,0.05)", border: "0.5px solid rgba(255,255,255,0.18)", color: "rgba(255,255,255,0.55)" },
};

export function AutoConfirmBadge({ order, startMs, now, readOnly, onNotice }: {
  order: AdminOrder; startMs: number; now: number; readOnly?: boolean; onNotice?: (msg: string) => void;
}) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState("");
  // a card order is confirmed by its payment: no badge (its Nekorekten result is the green / red pill)
  if (order.payment_method === "card" && order.auto_confirm_state !== "done") return null;
  // owner 07.12.2026 evening: released automatically on 07.12, returned for a call; its label already exists (used by "Потвърди")
  if (order.auto_confirm_state === "returned" && order.status === "new") return (
    <div style={{ marginTop: 6 }}>
      <span data-testid="auto-returned" style={{ background: "#7a1410", border: "1px solid #F09595", color: "#fff", fontSize: 12, fontWeight: 700, padding: "3px 10px", borderRadius: 6 }}>
        ⚠ {order.auto_confirm_skip_reason || "Авто-пусната 7 Dec — обади се преди пращане"}
      </span>
    </div>
  );
  const b = autoBadge(order, startMs, now);
  if (!b) return null;
  const stop = () => {
    if (!window.confirm("Да спра ли авто-потвърждението? Поръчката отива веднага в „За обаждане“.")) return;
    start(async () => {
      setErr("");
      const e = await stopAutoConfirmAction(order.id);
      if (e) { setErr(e); onNotice?.(e); }
    });
  };
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginTop: 6 }}>
      <span data-testid="auto-badge" data-auto={b.kind} title={b.kind === "pending" && order.auto_confirm_at ? `Потвърждава се автоматично в ${new Date(order.auto_confirm_at).toLocaleTimeString("bg-BG", { timeZone: "Europe/Sofia", hour: "2-digit", minute: "2-digit" })}` : undefined}
        style={{ ...STYLE[b.kind], fontSize: 11, fontWeight: 600, padding: "3px 10px", borderRadius: 6 }}>
        {autoBadgeText(b)}
      </span>
      {b.kind === "pending" && !readOnly && (
        <button type="button" disabled={pending} onClick={stop} data-testid="auto-stop"
          style={{ border: "0.5px solid #FAC775", color: "#FAC775", background: "transparent", fontSize: 11.5, padding: "3px 10px", borderRadius: 6, cursor: "pointer", opacity: pending ? 0.6 : 1 }}>
          {pending ? "…" : "Спри авто"}
        </button>
      )}
      {err && <span style={{ color: "#F09595", fontSize: 11.5 }}>{err}</span>}
    </div>
  );
}
