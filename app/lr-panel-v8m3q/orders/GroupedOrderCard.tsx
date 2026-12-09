"use client";
import { EmailLink, NoObf } from "./EmailLink";
import { useState, useTransition } from "react";
import { RiskBadge, RiskPanel, riskCardStyle } from "./RiskUi";
import { AutoConfirmBadge } from "./AutoConfirmUi";
import { callPlan, compareCalls, attemptsOf, type CallPlan } from "@/lib/call-plan";
import { NO_ANSWER_TODAY_TEXT } from "@/lib/no-answer";
import { CALL_TONE } from "./call-tone";
import { DEFAULT_AUTO_CONFIRM_START } from "@/lib/auto-confirm-rules";
import { riskLevel, type CustomerRisk } from "@/lib/customer-risk-shared";
import { isRoOfficeMethod } from "@/lib/ro/config";
import type { AdminOrder, CustomerHistory } from "@/lib/orders";
import { useBoardMoves } from "./board-moves";
import { confirmOrders, cancelOrders, markNoAnswerOrders, cancelAsDuplicate } from "./actions";
import { PartnerMarkBadge } from "./PartnerMarkBadge";
import { OrderItemsList } from "./OrderItemsList";
import { isRoOrder, fmtLei, fmtLeiWithEuro } from "@/lib/market";
import { PaymentBadge } from "./PaymentUi";
import type { DupGroup } from "@/lib/duplicate-orders";
import { DuplicateStrip, DUP_BG, DUP_BORDER } from "./DuplicateStrip";
import { CallButton, useDialReturn, sofiaHM } from "./CallUi";

function fmtDT(iso: string): string {
  try {
    return new Date(iso).toLocaleString("bg-BG", {
      day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Sofia",
    });
  } catch { return iso; }
}

const primaryBtn: React.CSSProperties = {
  display: "inline-flex", alignItems: "center", gap: 6, background: "#3B6D11", color: "#fff",
  border: "none", fontSize: 12, padding: "8px 16px", borderRadius: 8, fontWeight: 500, cursor: "pointer",
};
const outlineBtn = (border: string, color: string): React.CSSProperties => ({
  display: "inline-flex", alignItems: "center", gap: 6, border: `0.5px solid ${border}`, color,
  background: "transparent", fontSize: 12, padding: "8px 14px", borderRadius: 8, cursor: "pointer",
});
const pillBtn: React.CSSProperties = {
  border: "0.5px solid rgba(255,255,255,0.2)", color: "rgba(255,255,255,0.85)", background: "rgba(255,255,255,0.04)",
  fontSize: 12, padding: "7px 12px", borderRadius: 20, cursor: "pointer",
};
const backLink: React.CSSProperties = {
  background: "none", border: "none", color: "rgba(255,255,255,0.4)", fontSize: 11, cursor: "pointer", padding: 0, textAlign: "left",
};

// Merged view of 2+ NEW orders from the same customer with an IDENTICAL address.
// Actions apply to every order in the group at once. Nothing is merged in the DB.
export function GroupedOrderCard({
  orders, history, onSplit, onNotice, dup, onFocusOrder, risk, role, extConfigured = false, autoStartMs = Date.parse(DEFAULT_AUTO_CONFIRM_START), noAnsWho = null,
}: {
  orders: AdminOrder[];
  /** who pressed "Не вдига" last on these orders (the board reads it from their history), owner 09.12.2026 */
  noAnsWho?: { who: string; at: string } | null;
  history?: CustomerHistory;
  onSplit: () => void;
  onNotice?: (msg: string) => void;
  dup?: DupGroup;                        // repeat orders (lib/duplicate-orders.ts): yellow card + badge + the group with its actions
  onFocusOrder?: (ref: string) => void;
  risk?: CustomerRisk | null;   // некоректен клиент (one phone = one customer for the whole group)
  role?: string;
  autoStartMs?: number;
  extConfigured?: boolean;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [noAnsBusy, setNoAnsBusy] = useState(false);
  const [groupPressed, setGroupPressed] = useState(false);
  const [cancelStep, setCancelStep] = useState<"closed" | "refused">("closed");

  const sorted = [...orders].sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
  const last = sorted[sorted.length - 1]; // name + address come from the most recent order
  const ro = isRoOrder(last); // a group is never mixed: all Romanian or all Bulgarian (OrdersBoard.groupByCustomer)
  const money = (n: number) => (ro ? fmtLei(n) : `€${n.toFixed(2)}`);
  const ids = sorted.map((o) => o.id);
  const n = sorted.length;
  const total = sorted.reduce((s, o) => s + Number(o.total ?? 0), 0);
  const promoCodes = Array.from(new Set(sorted.map((o) => o.promo_code).filter(Boolean))) as string[];
  // "📞 Звънни" (CallUi.tsx): the group is always "За обаждане"; the dial time is kept per newest order, in this browser only.
  const dial = useDialReturn(last.id, true);
  const groupEmails = [...new Set(orders.map((o) => (o.email ?? "").trim()).filter(Boolean))];

  // Summed стока/доставка — only when EVERY order in the group has a reconciling
  // split, else a mix of legacy + new rows would under-count. Falls back to the
  // total-only line (same guard idea as OrderCard).
  const allHaveBreakdown = sorted.every((o) => {
    const s = o.subtotal != null ? Number(o.subtotal) : null;
    return s != null && s > 0 && Math.abs(s + Number(o.shipping_cost ?? 0) - Number(o.total ?? 0)) < 0.01;
  });
  const groupSub  = allHaveBreakdown ? sorted.reduce((s, o) => s + Number(o.subtotal ?? 0), 0) : null;
  const groupShip = allHaveBreakdown ? sorted.reduce((s, o) => s + Number(o.shipping_cost ?? 0), 0) : 0;

  // `to` / `only`: the status the orders move to on success (all of them, or just `only`); every success refreshes (board-moves.tsx).
  const moved = useBoardMoves();
  const run = (fn: () => Promise<string | null>, to?: string, only?: AdminOrder[]) =>
    start(async () => {
      setError("");
      try { const e = await fn(); if (e) { setError(e); onNotice?.(e); } else moved(to ? (only ?? sorted).map((o) => ({ id: o.id, status: to, seen: o.updated_at ?? null })) : []); }
      catch (e) { setError(e instanceof Error ? e.message : "Възникна грешка. Опитай пак."); }
    });
  const doCancel = (category: string, reason: string) =>
    run(async () => {
      const err = await cancelOrders(ids, category, reason);
      if (!err) setCancelStep("closed");
      return err;
    }, "cancelled");

  // ✕ on ONE order of the merged card: cancelled as a duplicate (stock goes back, no e-mail to the customer); the card keeps the rest.
  const removeOne = (o: AdminOrder) => {
    if (!window.confirm(`Сигурни ли сте? Да махна ли поръчка #${o.order_ref ?? o.id} (${fmtDT(o.created_at)}) като дубликат?\n\nНаличността се връща. Клиентът НЕ получава имейл.`)) return;
    run(() => cancelAsDuplicate(o.id), "cancelled", [o]);
  };

  let histBadge: { text: string; bg: string; fg: string };
  if (history && (history.confirmed || history.refused || history.notTaken)) {
    const risky = history.notTaken >= 2 || (history.notTaken > 0 && history.notTaken >= history.confirmed);
    histBadge = {
      text: `Клиент: потвърдил ${history.confirmed} · отказал ${history.refused} · невзел ${history.notTaken}`,
      bg: risky ? "#501313" : "rgba(255,255,255,0.06)", fg: risky ? "#F09595" : "rgba(255,255,255,0.6)",
    };
  } else {
    histBadge = { text: "Нов клиент", bg: "#173404", fg: "#97C459" };
  }

  // call colour (lib/call-plan.ts, owner 08.12.2026): the group takes the colour of its most urgent order
  const nowMs = Date.now();
  const plans: { plan: CallPlan; createdMs: number }[] = orders.filter((o) => o.status === "new")
    .map((o) => ({ plan: callPlan(o.call_attempts ?? 0, o.created_at, (o.call_attempt_times ?? []).filter(Boolean), nowMs, o.last_attempt_at), createdMs: Date.parse(o.created_at) }))
    .sort(compareCalls);
  const top = plans[0]?.plan ?? null;
  // owner 09.12.2026: "Не вдига (N) · последно 14:32" for the group (the highest count of its orders), no "/3", no schedule colours;
  // "3+ дни" red, never called = green frame, else a normal card
  const [localPresses, setLocalPresses] = useState<string[]>([]);
  const newOnes = orders.filter((o) => o.status === "new");
  const groupN = Math.max(0, ...newOnes.map((o) => attemptsOf(o.call_attempts, (o.call_attempt_times ?? []).filter(Boolean)))) + localPresses.length;
  const lastMs = Math.max(0, ...newOnes.flatMap((o) => [...(o.call_attempt_times ?? []), o.last_attempt_at].filter(Boolean).map((t) => Date.parse(String(t)) || 0)), ...localPresses.map((t) => Date.parse(t)));
  const lastText = lastMs ? new Date(lastMs).toLocaleString("bg-BG", { timeZone: "Europe/Sofia", ...(new Date(lastMs).toDateString() === new Date(nowMs).toDateString() ? {} : { day: "2-digit", month: "2-digit" }), hour: "2-digit", minute: "2-digit" }) : "";
  const old3 = newOnes.some((o) => nowMs - Date.parse(o.created_at) > 3 * 86_400_000);
  const late = old3;
  const tone = top ? (old3 ? CALL_TONE.red : groupN === 0 ? CALL_TONE.new : null) : null;
  const [riskOpen, setRiskOpen] = useState(false);
  // one "Не вдига" a day: the group button waits when every order of it got one today (the server checks each order too)
  void groupPressed;   // no daily limit since 09.12.2026
  // "Записвам…" at once, then "Следващ опит утре" (owner 08.12.2026) - never silent; an error stays in red under the buttons
  const pressNoAnswer = () => {
    if (noAnsBusy) return;
    setNoAnsBusy(true); setError("");
    window.dispatchEvent(new CustomEvent("lr-noanswer", { detail: { ids } }));   // before the answer: the board keeps the card where it is
    start(async () => {
      try {
        const e = await markNoAnswerOrders(ids);
        if (e === NO_ANSWER_TODAY_TEXT || e === null) {
          setGroupPressed(true); setLocalPresses((l) => [...l, new Date().toISOString()]);
        }
        else if (typeof e === "string" && e) { setError(e); onNotice?.(e); }
        else setError("Не се записа (панелът е стара версия). Презареди страницата и натисни пак.");
      } catch (err) { setError(err instanceof Error ? `Не се записа: ${err.message}` : "Не се записа. Опитай пак."); }
      finally { setNoAnsBusy(false); }
    });
  };
  return (
    <div data-late={late ? "1" : undefined} data-dup={dup ? "1" : undefined} data-form-open={pending || cancelStep !== "closed" ? "1" : undefined} data-call={top?.color} style={{ background: dup ? DUP_BG : tone ? tone.bg : "rgba(255,255,255,0.03)", border: `${tone?.strong ? "1px" : "0.5px"} solid ${dup ? DUP_BORDER : tone ? tone.border : "rgba(93,202,165,0.4)"}`, borderRadius: 12, padding: "16px 18px", boxShadow: "5px 5px 0 -2px rgba(255,255,255,0.03), 3px 3px 0 -1px rgba(93,202,165,0.15)", ...riskCardStyle(riskLevel(risk)) }}>
      {/* Header */}
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div>
          <div style={{ color: "#fff", fontSize: 15, fontWeight: 500, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            {last.name || "—"}
            {ro && <span title="Поръчки от Румъния" style={{ background: "rgba(0,43,127,0.35)", border: "0.5px solid rgba(255,206,0,0.55)", color: "#FFCE00", fontSize: 10, letterSpacing: "0.12em", padding: "2px 8px", borderRadius: 20, whiteSpace: "nowrap" }}>🇷🇴 RO</span>}
            <span style={{ background: "rgba(93,202,165,0.15)", color: "#5DCAA5", fontSize: 10, letterSpacing: "0.1em", textTransform: "uppercase", padding: "3px 9px", borderRadius: 20, border: "0.5px solid rgba(93,202,165,0.4)" }}>◈ {n} поръчки</span>
            {top && groupN > 0 && <span data-testid="no-answer-badge" style={{ background: "rgba(250,199,117,0.16)", border: "0.5px solid #FAC775", color: "#FAC775", fontSize: 11.5, fontWeight: 600, padding: "2px 9px", borderRadius: 20 }}>Не вдига ({groupN}){lastText ? ` · последно ${lastText}` : ""}{noAnsWho && Math.abs(Date.parse(noAnsWho.at) - lastMs) < 60_000 ? ` · ${noAnsWho.who}` : ""}</span>}
            {top && old3 && <span data-testid="old-3-days" style={{ background: "#A32D2D", color: "#fff", fontSize: 11, fontWeight: 800, padding: "2px 8px", borderRadius: 20 }}>3+ дни</span>}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 6 }}>
            <span style={{ display: "inline-block", background: histBadge.bg, color: histBadge.fg, fontSize: 11, padding: "3px 9px", borderRadius: 20 }}>{histBadge.text}</span>
            {/* A group only ever merges cash-on-delivery orders (card orders are never grouped, see OrdersBoard) */}
            <PaymentBadge order={last} />
          </div>
          <RiskBadge risk={risk} open={riskOpen} onToggle={() => setRiskOpen((v) => !v)} />
          <AutoConfirmBadge order={last} startMs={autoStartMs} now={Date.now()} onNotice={onNotice} />
        </div>
        <span style={{ background: "#412402", color: "#FAC775", fontSize: 10, letterSpacing: "0.12em", textTransform: "uppercase", padding: "4px 9px", borderRadius: 20 }}>Нова · за обаждане</span>
      </div>

      {/* Некоректен клиент: band + actions (on the newest order of the group) */}
      <RiskPanel order={last} risk={risk} role={role} extConfigured={extConfigured} onFocusOrder={onFocusOrder} onNotice={onNotice} open={riskOpen} />

      {dup && <DuplicateStrip group={dup} currentIds={ids} onFocusOrder={onFocusOrder ?? (() => {})} onNotice={onNotice} />}

      {/* Phone */}
      <CallButton phone={last.phone} prominent onDial={dial.onDial} />
      {/* E-mail(s) of the grouped orders (owner + employee only) */}
      <div style={{ margin: "0 0 12px", fontSize: 14, display: "flex", gap: 12, flexWrap: "wrap" }}>
        {groupEmails.length > 0
          ? groupEmails.map((e) => <EmailLink key={e} email={e} style={{ color: "#85B7EB", textDecoration: "none", wordBreak: "break-all" }} />)
          : <span style={{ color: "rgba(255,255,255,0.35)" }}>✉ няма имейл</span>}
      </div>

      {/* Details */}
      <div style={{ fontSize: 13, color: "rgba(255,255,255,0.75)", lineHeight: 1.7 }}>
        {/* Merged card, but every order stays its own block with its own ✕ (remove just that one as a duplicate) */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 6 }}>
          {sorted.map((o, i) => (
            <div key={o.id} data-testid="grouped-order" style={{ border: "0.5px solid rgba(255,255,255,0.12)", borderRadius: 10, padding: "8px 10px 4px", background: "rgba(0,0,0,0.15)" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 12 }}>
                <span style={{ color: "rgba(255,255,255,0.5)" }}>Поръчка {i + 1}</span>
                <span style={{ fontFamily: "monospace", color: "#fff" }}>{o.order_ref ?? o.id}</span>
                <span style={{ color: "rgba(255,255,255,0.45)" }}>{fmtDT(o.created_at)}</span>
                <span style={{ color: "#fff", fontWeight: 500 }}>{ro ? fmtLeiWithEuro(Number(o.total ?? 0)) : `€${Number(o.total ?? 0).toFixed(2)}`}</span>
                <button type="button" disabled={pending} onClick={() => removeOne(o)} data-testid="grouped-remove" title="Махни тази поръчка като дубликат"
                  style={{ marginLeft: "auto", border: "0.5px solid #A32D2D", color: "#F09595", background: "transparent", fontSize: 12, padding: "4px 11px", borderRadius: 8, cursor: "pointer", opacity: pending ? 0.6 : 1 }}>
                  ✕ Махни
                </button>
              </div>
              <OrderItemsList items={o.items ?? []} />
            </div>
          ))}
        </div>
        <div style={{ color: "#fff" }}>{ro ? (isRoOfficeMethod(last.shipping_method) ? "Locker / офис на Speedy (Румъния)" : "Куриер до адрес (Румъния)") : (last.shipping_method || (last.courier === "home" ? "Еконт до адрес" : "Еконт до офис"))} — {last.address ? <NoObf text={last.address} /> : "—"}{last.city ? `, ${last.city}` : ""}</div>
        {groupSub != null && (
          <div style={{ fontSize: 12, color: "rgba(255,255,255,0.5)", marginTop: 2, display: "flex", gap: 14, flexWrap: "wrap" }}>
            <span>Стока: <span style={{ color: "rgba(255,255,255,0.8)" }}>{money(groupSub)}</span></span>
            <span>Доставка: <span style={{ color: "rgba(255,255,255,0.8)" }}>{groupShip > 0 ? money(groupShip) : "—"}</span></span>
          </div>
        )}
        <div style={{ color: "#fff", fontWeight: 500 }}>{ro ? fmtLeiWithEuro(total) : `€${total.toFixed(2)}`}<span style={{ color: "rgba(255,255,255,0.4)", fontWeight: 400, fontSize: 12 }}> · обща сума от {n}-те · наложен платеж</span></div>
        {promoCodes.length > 0 && (
          <div style={{ marginTop: 4, fontSize: 12, color: "#C0DD97" }}>
            ◈ Промо {promoCodes.length > 1 ? "кодове" : "код"}: <span style={{ fontFamily: "monospace", color: "#fff", letterSpacing: "0.04em" }}>{promoCodes.join(" · ")}</span>
          </div>
        )}
        <div style={{ color: "rgba(255,255,255,0.4)", fontSize: 11, marginTop: 4, fontFamily: "monospace" }}>
          Поръчано на {n} пъти: {sorted.map((o) => fmtDT(o.created_at)).join(" · ")} · {sorted.map((o) => o.order_ref).filter(Boolean).join(" · ")}
        </div>
        {sorted.filter((o) => o.partner_mark).map((o) => (
          <div key={`pm-${o.id}`} style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 11, color: "rgba(255,255,255,0.4)", fontFamily: "monospace", marginTop: 6 }}>{o.order_ref}</span>
            <PartnerMarkBadge id={o.id} status={o.status} mark={o.partner_mark!} onNotice={onNotice} />
          </div>
        ))}
      </div>

      {/* Controls — apply to all orders in the group */}
      <div style={{ borderTop: "0.5px solid rgba(255,255,255,0.08)", marginTop: 14, paddingTop: 12, display: "flex", flexDirection: "column", gap: 12 }}>
        {cancelStep === "closed" ? (
          <>
            <div ref={dial.scrollRef} data-testid="call-result" style={dial.dialedAt ? { display: "flex", flexDirection: "column", gap: 10, background: dial.back ? "rgba(250,199,117,0.12)" : "rgba(250,199,117,0.06)", border: `1px solid ${dial.back ? "#FAC775" : "rgba(250,199,117,0.35)"}`, borderRadius: 12, padding: 12 } : { display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ color: dial.dialedAt ? "#FAC775" : "rgba(255,255,255,0.4)", fontSize: dial.dialedAt ? 12 : 10, letterSpacing: "0.16em", textTransform: "uppercase", fontWeight: dial.dialedAt ? 700 : 400 }}>
              {dial.dialedAt ? `📞 Звъннато в ${sofiaHM(dial.dialedAt)} · как мина? · за ${n}-те наведнъж` : `Резултат от обаждането · за ${n}-те наведнъж`}
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <button disabled={pending} onClick={() => run(() => confirmOrders(ids), "confirmed")} style={primaryBtn}>✓ Потвърждава {n}-те</button>
              <button disabled={pending || noAnsBusy} onClick={pressNoAnswer} style={{ ...outlineBtn("#854F0B", "#FAC775"), opacity: noAnsBusy ? 0.6 : 1 }}>{noAnsBusy ? "Записвам…" : `✆ Не вдига (${groupN})`}</button>
              <button onClick={() => setCancelStep("refused")} style={outlineBtn("#A32D2D", "#F09595")}>✕ Отказва</button>
              {/* the existing "Грешен / невалиден номер" cancel (grouped orders are cash on delivery only) */}
              {dial.dialedAt && <button disabled={pending} onClick={() => doCancel("wrong_number", "")} style={outlineBtn("rgba(255,255,255,0.3)", "rgba(255,255,255,0.75)")}>⌀ Грешен номер</button>}
              <button onClick={onSplit} style={{ ...backLink, marginLeft: "auto", borderBottom: "1px dotted rgba(255,255,255,0.3)" }}>раздели</button>
            </div>
            </div>
          </>
        ) : (
          /* Отказ (owner 04.12.2026): no reason any more - one question "Сигурни ли сте?" ДА / НЕ */
          <div data-testid="cancel-confirm" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <span style={{ color: "#F09595", fontSize: 14, fontWeight: 700 }}>Сигурни ли сте, че отказвате {n}-те поръчки?</span>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button disabled={pending} onClick={() => doCancel("refused", "")} style={{ ...outlineBtn("#A32D2D", "#fff"), background: "#A32D2D", fontWeight: 700 }}>ДА</button>
              <button disabled={pending} onClick={() => setCancelStep("closed")} style={outlineBtn("rgba(255,255,255,0.3)", "rgba(255,255,255,0.85)")}>НЕ</button>
            </div>
            {pending && <span style={{ color: "#FAC775", fontSize: 12 }}>Записвам отказа…</span>}
          </div>
        )}
        {error && <p style={{ color: "#F09595", fontSize: 12, margin: 0 }}>{error}</p>}
      </div>
    </div>
  );
}
