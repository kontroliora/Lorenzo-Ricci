"use client";
import { EmailLink, NoObf } from "./EmailLink";
import { useState, useEffect, useTransition } from "react";
import { createPortal } from "react-dom";
import { useBoardMoves } from "./board-moves";
import { RiskBadge, RiskPanel, riskCardStyle, NekReportsList } from "./RiskUi";
import { riskLevel, type CustomerRisk } from "@/lib/customer-risk-shared";
import { isRoOfficeMethod } from "@/lib/ro/config";
import type { AdminOrder, CustomerHistory, StatusLogRow } from "@/lib/orders";
import { isReturn, isPendingPayment, isDeadCardAttempt, hasComplaint, complaintAmountOf, complaintStateLabel, goodsOf, COMPLAINT_STATES } from "@/lib/order-status";
import { isPaidCard, hasCardMoney, cardMoneyMissing } from "@/lib/payments";
import {
  confirmOrder,
  cancelOrder,
  markNoAnswer,
  shipOrder,
  shipRoOrder,
  markCompleted,
  markReturned,
  decideReturn,
  setFake,
  restoreFake,
  addOrderNote,
  openComplaint,
  setComplaintState,
  clearComplaint,
  cancelAsDuplicate,
  type ComplaintOutcome,
} from "./actions";
import { callPlan, attemptLines, attemptsOf, CALL_MAX_ATTEMPTS, type CallColor } from "@/lib/call-plan";
import { NO_ANSWER_TODAY_TEXT } from "@/lib/no-answer";
import { CALL_TONE } from "./call-tone";
import { OrderItemsList } from "./OrderItemsList";
import { PartnerMarkBadge } from "./PartnerMarkBadge";
import { isRoOrder, fmtLei, fmtLeiWithEuro } from "@/lib/market";
import { PaymentBadge, PaidCardCollectLine, CardMoneyMissingLine, RoPaymentLine } from "./PaymentUi";
import { refundPlan } from "@/lib/stripe-mode";
import { onePlusOneOfOrder } from "@/lib/one-plus-one";
import type { DupGroup } from "@/lib/duplicate-orders";
import { DuplicateStrip, DUP_BG, DUP_BORDER } from "./DuplicateStrip";
import { AutoConfirmBadge } from "./AutoConfirmUi";
import { DEFAULT_AUTO_CONFIRM_START } from "@/lib/auto-confirm-rules";
import { hasJewelleryLines } from "@/lib/fulfillment-filter";
import { hasPartnerPart } from "@/lib/shipment-split";
import { actionText, actionLine, whoName, shortWhen, secWhen, noAnswerOwnerLines, isEmailConfirm, EMAIL_CONFIRM_TEXT } from "@/lib/admin-names";
import { FAKE_REASONS, isFakeMarkRow, fakeReasonOf } from "@/lib/fake-reason";
import { LabelBox } from "./LabelBox";
import { CallButton, useDialReturn, sofiaHM } from "./CallUi";
import { ParcelsBox } from "./ParcelsBox";
import { CreateOrderForm } from "./CreateOrderForm";
import { EditOrderForm } from "./EditOrderForm";

const STATUS_BADGE: Record<string, { label: string; bg: string; fg: string }> = {
  new:       { label: "Нова · за обаждане", bg: "#412402", fg: "#FAC775" },
  confirmed: { label: "За изпълнение",       bg: "#173404", fg: "#97C459" },
  shipped:   { label: "Изпратена",           bg: "#04342C", fg: "#5DCAA5" },
  completed: { label: "Завършена",           bg: "#0C447C", fg: "#85B7EB" },
  cancelled: { label: "Отказана",            bg: "#501313", fg: "#F09595" },
  returned:  { label: "Върната",             bg: "#4A1B0C", fg: "#F0997B" },
  returning: { label: "Връща се",            bg: "#4A1B0C", fg: "#F0997B" },
  restocked: { label: "Върната · в наличност", bg: "#173404", fg: "#97C459" },
  pending_payment: { label: "Чака плащане",    bg: "#412402", fg: "#FAC775" },
};
const DEAD_ATTEMPT_BADGE = { label: "Неплатена · изтекла", bg: "#2C2C2A", fg: "#D3D1C7" };

function fmtDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString("bg-BG", {
      day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Sofia",
    });
  } catch { return iso; }
}

// A stored comment line looks like "[8 юли 14:30] текст"; split the stamp off
// for styling. Old plain-text notes (no stamp) render as-is.
function splitNote(line: string): { stamp: string | null; text: string } {
  const m = line.match(/^\[([^\]]+)\]\s*(.*)$/);
  return m ? { stamp: m[1], text: m[2] || "" } : { stamp: null, text: line };
}

const outlineBtn = (border: string, color: string): React.CSSProperties => ({
  display: "inline-flex", alignItems: "center", gap: 6, border: `0.5px solid ${border}`, color,
  background: "transparent", fontSize: 12, padding: "8px 14px", borderRadius: 8, cursor: "pointer",
});
const primaryBtn: React.CSSProperties = {
  display: "inline-flex", alignItems: "center", gap: 6, background: "#3B6D11", color: "#fff",
  border: "none", fontSize: 12, padding: "8px 16px", borderRadius: 8, fontWeight: 500, cursor: "pointer",
};
const pillBtn: React.CSSProperties = {
  border: "0.5px solid rgba(255,255,255,0.2)", color: "rgba(255,255,255,0.85)", background: "rgba(255,255,255,0.04)",
  fontSize: 12, padding: "7px 12px", borderRadius: 20, cursor: "pointer",
};
// "Създай подобна" / "Редактирай данни" (owner 08.12.2026): small icon buttons, the name in the tooltip
const iconBtn: React.CSSProperties = {
  width: 28, height: 28, display: "inline-grid", placeItems: "center", borderRadius: 8, fontSize: 14, lineHeight: 1, padding: 0,
  background: "transparent", border: "0.5px solid rgba(255,255,255,0.22)", color: "rgba(255,255,255,0.7)", cursor: "pointer",
};
const backLink: React.CSSProperties = {
  background: "none", border: "none", color: "rgba(255,255,255,0.4)", fontSize: 11, cursor: "pointer", padding: 0, textAlign: "left",
};

const sofiaDateTime = (iso: string) =>
  new Date(iso).toLocaleString("bg-BG", { timeZone: "Europe/Sofia", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

export function OrderCard({
  order, history, log, now, onNotice, stripeKey = "none", dup, onFocusOrder, labelsMode = "off", risk, role, staffGroup = null, extConfigured = false, siblings = [], autoStartMs = Date.parse(DEFAULT_AUTO_CONFIRM_START),
}: {
  order: AdminOrder;
  history?: CustomerHistory;
  log?: StatusLogRow[];
  now: number;
  onNotice?: (msg: string) => void; // board-level banner: the card may leave the tab (and unmount) right after the action
  stripeKey?: "live" | "test" | "none"; // mode of the site's Stripe key: decides whether cancelling a card order refunds it
  dup?: DupGroup;                        // repeat orders of the same customer within 72 h (lib/duplicate-orders.ts): yellow card + badge
  onFocusOrder?: (ref: string) => void;  // jump to another order of that group
  labelsMode?: "off" | "demo" | "live";  // Econt labels from the panel (lib/econt-shipping.ts)
  risk?: CustomerRisk | null;            // некоректен клиент (lib/customer-risk.ts): red card + badge + band
  role?: string;
  staffGroup?: "koko" | "womens_jewelry" | null;   // Коко / Деивид: "Ти пращаш" on a mixed order (lib/mixed-view.ts)
  extConfigured?: boolean;               // NEKOREKTEN_API_KEY is set (the value never reaches the browser)
  siblings?: AdminOrder[];               // the same customer's OTHER open orders (за обаждане / за изпълнение) on this board
  autoStartMs?: number;                  // AUTO_CONFIRM_START (lib/auto-confirm-rules.ts)
}) {
  const seen = order.updated_at ?? null;   // optimistic lock: the action is refused if someone else changed the order since
  const lastAction = [...(log ?? [])].reverse().find((r) => r.old_status !== "печат");
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const ro = isRoOrder(order); // Romanian order: lei, AWB of a Romanian courier, every action also e-mails the customer in Romanian
  const [tracking, setTracking] = useState(order.tracking_number ?? "");
  const [trackUrl, setTrackUrl] = useState("");
  const [noteDraft, setNoteDraft] = useState("");
  const [fakeOpen, setFakeOpen] = useState(false);
  const [fakeReason, setFakeReason] = useState("");
  const [fakeNote, setFakeNote] = useState("");
  const [hoursOpen, setHoursOpen] = useState<number | null>(null);
  const [similarOpen, setSimilarOpen] = useState(false); // "Създай подобна": the manual-order form, filled from this order
  const [riskOpen, setRiskOpen] = useState(false);       // the "N сигнала" pill: Nekorekten details + buttons (owner 08.12.2026)
  const [editOpen, setEditOpen] = useState(false);       // "✎ Редактирай данни" (EditOrderForm.tsx): customer data only

  const [cancelStep, setCancelStep] = useState<"closed" | "refused" | "wrong_number">("closed");
  // labels the system made for the parcels still to send: then the card does not ask for a tracking number (04.12.2026)
  const autoLabels = ro ? [] : (order.shipments ?? []).filter((p) => p.status === "pending" && p.econt_label_status === "created" && p.econt_shipment_number).map((p) => String(p.econt_shipment_number));
  const [manualTrack, setManualTrack] = useState(false);

  // Рекламация — a delivered parcel that came back. Its own little form, so a
  // click can never register one by accident.
  const [complaintStep, setComplaintStep] = useState<"closed" | "form">("closed");
  const [complaintAmt, setComplaintAmt] = useState("");
  const [complaintReason, setComplaintReason] = useState("");
  const [complaintRestock, setComplaintRestock] = useState(true);
  // Какво става с парите. „Замяна" и „не приемам" не махат нищо от оборота.
  const [complaintOutcome, setComplaintOutcome] = useState<ComplaintOutcome>("open");

  // Age is a visual warning only — it never touches the reservation.
  useEffect(() => {
    setHoursOpen((Date.now() - new Date(order.created_at).getTime()) / 3_600_000);
  }, [order.created_at]);

  // "Не вдига" pressed on THIS screen (owner 08.12.2026): the card turns grey at once, before the board's refresh brings the new row
  // (that took ~6 s on a computer, longer on a phone, and people thought nothing had happened). Dropped when the server row has it.
  // owner 09.12.2026: every press counts (no daily limit) - the presses of this screen are kept until the server row has them
  const [pressedLocal, setPressedLocal] = useState<string[]>([]);
  const [noAnsBusy, setNoAnsBusy] = useState(false);
  const serverTimes = (order.call_attempt_times ?? []).filter(Boolean);
  const serverN = attemptsOf(order.call_attempts, serverTimes);
  const localOnly = pressedLocal.filter((p) => !serverTimes.some((t) => Math.abs(Date.parse(t) - Date.parse(p)) < 20_000));
  const attemptTimes = [...serverTimes, ...localOnly];
  const attemptsN = Math.max(serverN + localOnly.length, attemptTimes.length);
  // "Не вдига (N) · последно 14:32" (owner 09.12.2026): the count and the time of the last press, no "/3"
  const lastPressMs = Math.max(0, ...attemptTimes.map((t) => Date.parse(t)).filter(Number.isFinite), order.last_attempt_at ? Date.parse(order.last_attempt_at) || 0 : 0);
  const lastPressText = lastPressMs ? (() => {
    const d = new Date(lastPressMs);
    const day = (x: Date) => x.toLocaleDateString("bg-BG", { timeZone: "Europe/Sofia", day: "2-digit", month: "2-digit" });
    const hm = d.toLocaleTimeString("bg-BG", { timeZone: "Europe/Sofia", hour: "2-digit", minute: "2-digit" });
    return day(d) === day(new Date(now)) ? hm : `${day(d)} ${hm}`;
  })() : "";
  // who pressed last (owner 09.12.2026: "ако са натискали не вдига, искам и аз да го виждам" - and they see the owner's): from the
  // order's history, only when that row IS the last press (a press of this screen not yet in the history shows no name)
  const lastNoAnsRow = (log ?? []).filter((l) => l.old_status === "не вдига").sort((x, y) => Date.parse(y.changed_at) - Date.parse(x.changed_at))[0];
  const lastNoAnsWho = lastNoAnsRow && Math.abs(Date.parse(lastNoAnsRow.changed_at) - lastPressMs) < 60_000 ? whoName(lastNoAnsRow.changed_by_email) : "";
  const noAnsText = `Не вдига (${attemptsN})${lastPressText ? ` · последно ${lastPressText}` : ""}${lastNoAnsWho ? ` · ${lastNoAnsWho}` : ""}`;
  // The call schedule of the instruction on top (owner 07.12.2026, lib/call-plan.ts): "Опит n/3", "Следващо обаждане", red when late.
  const plan = order.status === "new" && !order.excluded_from_stock && !order.staff_part?.viewOnly && !hasCardMoney(order)   // Коко on a mixed order: Деивид calls
    ? callPlan(attemptsN, order.created_at, attemptTimes, now, order.last_attempt_at)
    : null;
  // owner 08.12.2026: an order waiting for confirmation more than 3 days: "3+ дни" badge + red card (stays, owner 09.12.2026)
  const old3 = !!plan && now - Date.parse(order.created_at) > 3 * 86_400_000;
  // Card colour (owner 08.12.2026, lib/call-plan.ts): red = missed call, yellow = call today, grey = called today (next one tomorrow),
  // green frame = new order, orange = 3/3 (decide). "Не вдига (N/3)" always visible.
  // owner 08.12.2026 (final): a "3+ дни" order is RED wherever its section puts it
  // owner 09.12.2026: no schedule colours any more - "3+ дни" red, a new (never called) order its green frame, the rest a normal card
  const color: CallColor | null = plan ? (old3 ? "red" : attemptsN === 0 ? "new" : null) : null;
  const isLate = color === "red";
  // the card: "3+ дни" red; "звъннато днес" (grey) looks like any card (owner 08.12.2026: no grey, no fading)
  const tone = color ? CALL_TONE[color] : null;

  // Never let an action error bubble to React's error boundary (which shows the
  // "client-side exception" full-page crash). Always surface it as inline text.
  // `to`: the status the order moves to on success (the board shows it there at once, board-moves.tsx); every success refreshes.
  const moved = useBoardMoves();
  const run = (fn: () => Promise<string | null>, to?: string) =>
    start(async () => {
      setError("");
      try {
        const err = await fn();
        if (err) { setError(err); onNotice?.(`${order.order_ref ?? order.id}: ${err}`); }
        else moved(to ? [{ id: order.id, status: to, seen }] : []);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Възникна грешка. Опитай пак.");
      }
    });

  // "Не вдига" (owner 08.12.2026): "Записвам…" at once; success → grey card + "Следващ опит утре" at once; the server's "already today"
  // → the same (not counted, said in words); any other answer → red text under the buttons. Never silent.
  const pressNoAnswer = () => {
    if (noAnsBusy) return;
    setNoAnsBusy(true);
    setError("");
    const at = new Date().toISOString();
    // before the server answers (its reply may already carry the refreshed list): the board keeps this card where it is
    window.dispatchEvent(new CustomEvent("lr-noanswer", { detail: { ids: [order.id] } }));
    start(async () => {
      try {
        const err = await markNoAnswer(order.id, seen, attemptsN);
        if (typeof err === "string" && err && err !== NO_ANSWER_TODAY_TEXT) { setError(err); onNotice?.(`${order.order_ref ?? order.id}: ${err}`); }
        else if (err === null || err === NO_ANSWER_TODAY_TEXT) setPressedLocal((l) => [...l, at]);
        else setError("Не се записа (панелът е стара версия). Презареди страницата и натисни пак.");
      } catch (e) {
        setError(e instanceof Error ? `Не се записа: ${e.message}` : "Не се записа. Опитай пак.");
      } finally {
        setNoAnsBusy(false);
      }
    });
  };

  // Close the picker only if the cancel actually succeeded — on error the run()
  // helper surfaces it inline and we stay put (no silent "looks like it worked").
  const doCancel = (category: string, reason: string) =>
    run(async () => {
      const err = await cancelOrder(order.id, category, reason, seen);
      if (!err) setCancelStep("closed");
      return err;
    }, "cancelled");

  // Card payments: an open card payment (pending_payment) is NOT an order yet - read-only card, no actions.
  const pendingPay = isPendingPayment(order);
  const deadAttempt = isDeadCardAttempt(order);   // card checkout that expired / failed unpaid
  // Коко on a MIXED order (owner, 02.12.2026): he sees his parcel only; Деивид calls and confirms it - no order-level actions here.
  const staffPart = order.staff_part;
  const viewOnly = !!staffPart?.viewOnly;
  const readOnly = pendingPay || deadAttempt || viewOnly;
  const paidCard = isPaidCard(order);           // refund / cancel logic (server side uses the same predicate)
  const cardMoney = hasCardMoney(order);        // display: Stripe has the money, the courier collects 0
  const cardMissing = cardMoneyMissing(order);
  // A test card payment (Stripe test mode / no Stripe key here) is cancelled without a refund and without an e-mail to the customer.
  const testPay = paidCard && refundPlan(order.stripe_session_id, stripeKey === "live" ? "sk_live_x" : stripeKey === "test" ? "sk_test_x" : "").action === "skip";
  const badge = deadAttempt ? DEAD_ATTEMPT_BADGE : (STATUS_BADGE[order.status] ?? STATUS_BADGE.new);
  const excluded = order.excluded_from_stock;
  // Who marked it fake and when (order_status_log, owner only): the newest "маркиране → фалшива/тестова" row.
  const fakeMark = excluded ? [...(log ?? [])].reverse().find(isFakeMarkRow) : undefined;
  const fakeWhy = fakeMark ? fakeReasonOf(fakeMark) : null;
  // "📞 Звънни": the dial time lives in this browser only; on the return to the panel the result buttons come up (CallUi.tsx).
  const dial = useDialReturn(order.id, order.status === "new");

  // COD breakdown (стока / доставка / общо). Legacy rows have no subtotal → show
  // only the total, exactly as before, so a mixed list (old + new) stays clean.
  // Guard on reconciliation (sub + shipping === total) so a half-filled row never
  // renders a breakdown that doesn't add up.
  const cod = Number(order.total ?? 0);
  const codSub = order.subtotal != null ? Number(order.subtotal) : null;
  const codShip = Number(order.shipping_cost ?? 0);
  const cardOff = ro ? 0 : Number(order.card_discount ?? 0);   // Romania has no card discount (25.10.2026)   // 5% for paying by card (max €25 / 130 lei): subtotal - card discount + delivery = total
  // 1+1 groups (lib/one-plus-one.ts): read back from the order's own lines (lines - goods - promo code).
  const paidLines = ((order.items ?? []) as { slug?: unknown; price?: unknown; quantity?: unknown; qty?: unknown; gift?: unknown }[]).filter((i) => !i.gift);
  const linesGross = paidLines.reduce((s, i) => s + Number(i.price ?? 0) * Number(i.quantity ?? i.qty ?? 1), 0);
  const opoOff = codSub != null ? onePlusOneOfOrder(paidLines, linesGross - codSub - Number(order.promo_discount ?? 0)) : 0;
  const showBreakdown = codSub != null && codSub > 0 && Math.abs(codSub - cardOff + codShip - cod) < 0.01;
  // Money: euro for Bulgaria, lei for Romania (with the euro equivalent next to the total).
  const money = (n: number) => (ro ? fmtLei(n) : `€${n.toFixed(2)}`);
  // Коко / Деивид (owner 08.12.2026): never a word about the turnover ("оборот") anywhere on the card
  const staffView = role === "fulfillment";
  const totalLabel = ro ? fmtLeiWithEuro(cod) : `€${cod.toFixed(2)}`;

  // Рекламация (supabase/orders_complaints.sql): a DELIVERED parcel the customer
  // sent back. The order stays "Завършена" — this rides on top of it, and its
  // amount is what the Оборот tab takes out of the turnover.
  const complaint = hasComplaint(order);
  const complaintMoney = complaintAmountOf(order);
  const complaintGoods = goodsOf(order);

  // Notes shown on every card, every status, to owner AND employee. Two sources:
  // the note from "Създай поръчка" (order.notes) + appended call comments
  // (order.call_notes, newline-separated history). Nothing is ever hidden.
  const creationNote = (order.notes ?? "").trim();
  const commentLines = (order.call_notes ?? "").split("\n").map((s) => s.trim()).filter(Boolean);
  const hasNotes = creationNote.length > 0 || commentLines.length > 0;
  const noteCount = commentLines.length + (creationNote ? 1 : 0);
  const addNote = () => run(async () => {
    const t = noteDraft.trim();
    if (!t) return null;
    const err = await addOrderNote(order.id, t);
    if (!err) setNoteDraft("");
    return err;
  });

  let histBadge: { text: string; bg: string; fg: string };
  if (history && (history.confirmed || history.refused || history.notTaken)) {
    const risky = history.notTaken >= 2 || (history.notTaken > 0 && history.notTaken >= history.confirmed);
    histBadge = {
      text: `Клиент: потвърдил ${history.confirmed} · отказал ${history.refused} · невзел ${history.notTaken}`,
      bg: risky ? "#501313" : "rgba(255,255,255,0.06)",
      fg: risky ? "#F09595" : "rgba(255,255,255,0.6)",
    };
  } else {
    histBadge = { text: "Нов клиент", bg: "#173404", fg: "#97C459" };
  }

  // "Маркирай като фалшива / тестова" (owner, 03.12.2026): only the owner sees it, and it asks for a reason first (lib/fake-reason.ts).
  // The picked reason goes into the history; "Друга" needs a few words. Nothing is marked until "Маркирай".
  const fakeLink = role !== "owner" ? null : !fakeOpen ? (
    <button
      disabled={pending}
      data-testid="fake-open"
      onClick={() => { setFakeOpen(true); setFakeReason(""); setFakeNote(""); }}
      style={{ background: "none", border: "none", color: "rgba(255,255,255,0.28)", fontSize: 11, borderBottom: "1px dotted rgba(255,255,255,0.25)", cursor: "pointer", padding: 0 }}
    >
      маркирай като фалшива / тестова
    </button>
  ) : (
    <div data-testid="fake-reason" style={{ display: "flex", flexDirection: "column", gap: 8, background: "rgba(255,255,255,0.03)", border: "0.5px solid rgba(255,255,255,0.15)", borderRadius: 10, padding: 10, maxWidth: 420 }}>
      <div style={{ color: "rgba(255,255,255,0.6)", fontSize: 12 }}>{staffView ? "Причина:" : "Причина (поръчката ще бъде скрита от оборота):"}</div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {FAKE_REASONS.map((r) => (
          <button key={r.key} type="button" onClick={() => setFakeReason(r.key)}
            style={{ ...outlineBtn(fakeReason === r.key ? "#F09595" : "rgba(255,255,255,0.2)", fakeReason === r.key ? "#F09595" : "rgba(255,255,255,0.7)"), fontSize: 12, padding: "6px 10px", background: fakeReason === r.key ? "rgba(240,149,149,0.12)" : "transparent" }}>
            {r.label}
          </button>
        ))}
      </div>
      {fakeReason && (
        <input value={fakeNote} onChange={(e) => setFakeNote(e.target.value)} maxLength={200}
          placeholder={fakeReason === "other" ? "Напишете причината…" : "Бележка (по желание)"}
          style={{ background: "rgba(255,255,255,0.04)", border: "0.5px solid rgba(255,255,255,0.12)", borderRadius: 8, padding: "7px 10px", color: "#fff", fontSize: 12 }} />
      )}
      <div style={{ display: "flex", gap: 8 }}>
        <button disabled={pending || !fakeReason || (fakeReason === "other" && fakeNote.trim().length < 3)}
          onClick={() => run(async () => { const e = await setFake(order.id, fakeReason, fakeNote); if (!e) setFakeOpen(false); return e; })}
          style={{ ...outlineBtn("#A32D2D", "#F09595"), opacity: !fakeReason || (fakeReason === "other" && fakeNote.trim().length < 3) ? 0.45 : 1 }}>Маркирай</button>
        <button type="button" onClick={() => setFakeOpen(false)} style={outlineBtn("rgba(255,255,255,0.2)", "rgba(255,255,255,0.7)")}>Откажи</button>
      </div>
    </div>
  );

  const dupHere = !!dup && !excluded && !readOnly;
  // Коко / Деивид (owner 08.12.2026, "опрости"): at most 3 labels, in this order: Дубликат -> Не вдига (N/3) -> 3+ дни.
  // Дубликат = the same customer has another OPEN order (or a repeat order of the 72 h strip); tap = open that order.
  const dupRef = !excluded && !readOnly
    ? (siblings[0]?.order_ref ?? (dupHere ? dup?.orders.find((x) => x.id !== order.id)?.order_ref : null) ?? null)
    : null;
  const staffLabels: { key: string; node: React.ReactNode }[] = [];
  if (staffView) {
    if (dupRef) staffLabels.push({ key: "dup", node: (
      <button type="button" data-testid="staff-dup-label" onClick={() => onFocusOrder?.(dupRef)} title="Същият клиент има още една отворена поръчка: отвори я"
        style={{ background: "#7A3E00", border: "1px solid #F59E0B", color: "#FFD08A", fontSize: 11.5, fontWeight: 700, padding: "2px 9px", borderRadius: 20, cursor: "pointer", whiteSpace: "nowrap" }}>
        Дубликат · виж {dupRef}
      </button>) });
    if (plan && attemptsN > 0) staffLabels.push({ key: "noans", node: <span data-testid="no-answer-badge" style={{ background: "rgba(250,199,117,0.16)", border: "0.5px solid #FAC775", color: "#FAC775", fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 20, whiteSpace: "nowrap" }}>{noAnsText}</span> });
    if (old3) staffLabels.push({ key: "old3", node: <span data-testid="old-3-days" style={{ background: "#A32D2D", color: "#fff", fontSize: 11, fontWeight: 800, padding: "2px 8px", borderRadius: 20, whiteSpace: "nowrap" }}>3+ дни</span> });
  }
  // An action picker or a running action on this card: the panel must not reload itself now (components/admin/VersionWatch.tsx).
  // 04.12.2026: the auto-reload for a new build landed between "✕ Отказва" and the reason, and the refusal was never sent.
  const busyHere = pending || cancelStep !== "closed" || fakeOpen || complaintStep !== "closed" || editOpen || similarOpen || manualTrack || noteDraft.trim() !== "" || tracking.trim() !== (order.tracking_number ?? "");
  return (
    <div data-late={isLate ? "1" : undefined} data-dup={dupHere ? "1" : undefined} data-form-open={busyHere ? "1" : undefined} data-call={color ?? undefined} style={{ background: dupHere ? DUP_BG : tone ? tone.bg : "rgba(255,255,255,0.03)", border: `${tone?.strong || dupHere ? "1px" : "0.5px"} solid ${excluded ? "rgba(255,255,255,0.06)" : dupHere ? DUP_BORDER : tone ? tone.border : "rgba(255,255,255,0.1)"}`, borderRadius: 12, padding: "16px 18px", opacity: excluded ? 0.55 : 1, ...riskCardStyle(excluded ? null : riskLevel(risk)) }}>
      {/* Header */}
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div>
          <div style={{ color: "#fff", fontSize: 15, fontWeight: 500 }}>
            {plan && !staffView && attemptsN > 0 && <span data-testid="no-answer-badge" style={{ marginRight: 8, background: "rgba(250,199,117,0.16)", border: "0.5px solid #FAC775", color: "#FAC775", fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 20, verticalAlign: "middle", whiteSpace: "nowrap" }}>{noAnsText}</span>}
            {order.name || "—"}
            {order.order_ref && <span style={{ color: "rgba(255,255,255,0.35)", fontSize: 12, marginLeft: 8, fontFamily: "monospace" }}>{order.order_ref}</span>}
            {ro && <span title="Поръчка от Румъния" style={{ marginLeft: 8, background: "rgba(0,43,127,0.35)", border: "0.5px solid rgba(255,206,0,0.55)", color: "#FFCE00", fontSize: 10, letterSpacing: "0.12em", padding: "2px 8px", borderRadius: 20, verticalAlign: "middle", whiteSpace: "nowrap" }}>🇷🇴 RO</span>}
          </div>
          {staffView ? (staffLabels.length > 0 && (
            <div data-testid="staff-labels" style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
              {staffLabels.slice(0, 3).map((l) => <span key={l.key} style={{ display: "contents" }}>{l.node}</span>)}
            </div>
          )) : (
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 5 }}>
            <span style={{ display: "inline-block", background: histBadge.bg, color: histBadge.fg, fontSize: 11, padding: "3px 9px", borderRadius: 20 }}>{histBadge.text}</span>
            <PaymentBadge order={order} />
          </div>
          )}
          <RiskBadge risk={excluded ? null : risk} open={riskOpen} onToggle={() => setRiskOpen((v) => !v)} />
          {!excluded && <AutoConfirmBadge order={order} startMs={autoStartMs} now={now} readOnly={readOnly} onNotice={onNotice} />}
          {lastAction && (
            <div title="Последно действие по поръчката" style={{ color: "rgba(255,255,255,0.5)", fontSize: 11.5, marginTop: 6 }}>
              ↻ {actionLine(lastAction)}
            </div>
          )}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0, flexWrap: "wrap", justifyContent: "flex-end", maxWidth: "100%" }}>
          {excluded && <span style={{ background: "#2C2C2A", color: "#D3D1C7", fontSize: 10, letterSpacing: "0.12em", textTransform: "uppercase", padding: "4px 9px", borderRadius: 20 }}>Фалшива</span>}
          {!staffView && order.is_manual && <span style={{ background: "#3C3489", color: "#CECBF6", fontSize: 10, letterSpacing: "0.12em", textTransform: "uppercase", padding: "4px 9px", borderRadius: 20 }}>Ръчна</span>}
          {!staffView && (order.source_site === "chronobg") && <span style={{ background: "#4C1D95", color: "#C4B5FD", fontSize: 10, letterSpacing: "0.12em", textTransform: "uppercase", padding: "4px 9px", borderRadius: 20 }}>CHRONOBG</span>}
          {(order.needs_review) && <span title="Артикулите не са разпознати автоматично — провери" style={{ background: "#78350F", color: "#FCD34D", fontSize: 10, letterSpacing: "0.12em", textTransform: "uppercase", padding: "4px 9px", borderRadius: 20 }}>⚠ Провери</span>}
          {!staffView && hasJewelleryLines(order) && <span title="Поръчката съдържа бижута от дамската колекция" style={{ background: "#3B0764", color: "#E9D5FF", fontSize: 10, letterSpacing: "0.12em", padding: "4px 9px", borderRadius: 20 }}>съдържа бижута</span>}
          {!staffView && <span style={{ background: badge.bg, color: badge.fg, fontSize: 10, letterSpacing: "0.12em", textTransform: "uppercase", padding: "4px 9px", borderRadius: 20 }}>{badge.label}</span>}
          <span style={{ color: "rgba(255,255,255,0.35)", fontSize: 12 }}>{fmtDate(order.created_at)}</span>
          {/* The manual-order form is Bulgarian (euro, cash on delivery): not offered on a Romanian order. */}
          {!ro && (
            <button onClick={() => setSimilarOpen(true)} title="Създай подобна: нова ръчна поръчка с данните и продуктите на тази" aria-label="Създай подобна"
              style={iconBtn}>⧉</button>
          )}
          {/* Bulgarian (Econt) orders only; Коко on a mixed order (view only) cannot: Деивид owns its data. Server checks again. */}
          {!ro && !order.is_international && !readOnly && (
            <button data-testid="edit-order-btn" onClick={() => setEditOpen(true)} title="Редактирай данни: име, телефон, имейл, офис / адрес, бележка (без продукти и суми)" aria-label="Редактирай данни"
              style={iconBtn}>✎</button>
          )}
        </div>
      </div>
      {/* Portal: the card's own opacity (a fake order) must not dim the form. */}
      {/* Деивид (fulfillment; every order on his board that he works has a new-collection line, a mixed one shown whole): only the new collection */}
      {editOpen && createPortal(<EditOrderForm order={order} onClose={() => setEditOpen(false)} onNotice={onNotice} />, document.body)}
      {similarOpen && createPortal(<CreateOrderForm from={order} onClose={() => setSimilarOpen(false)} onlyNewCollection={role === "fulfillment" && hasPartnerPart(order as never)} staff={staffView} />, document.body)}

      {/* Некоректен клиент: the red band with the full history + external reports, manual mark, re-check, report */}
      {!excluded && !readOnly && <RiskPanel order={order} risk={risk} role={role} extConfigured={extConfigured} onFocusOrder={onFocusOrder} onNotice={onNotice} open={riskOpen} />}
      {/* read-only card (Коко on a mixed order): no buttons, but the reports themselves still open (owner 09.12.2026) */}
      {!excluded && readOnly && riskOpen && <NekReportsList orderId={order.id} reloadKey={0} />}

      {/* Econt label: number, print, status, error + retry (every role that sees the order) */}
      {/* parcels (01.12.2026): a mixed order always shows its two parcels; a one-parcel order its label box while labels are on */}
      {(order.shipments?.length ?? 0) > 1
        ? <ParcelsBox order={order} mode={labelsMode} onNotice={onNotice} role={role} staffGroup={staffGroup} />
        : labelsMode !== "off" && !ro && !order.is_international && ((order.shipments?.length ?? 0) === 1
          ? <ParcelsBox order={order} mode={labelsMode} onNotice={onNotice} role={role} staffGroup={staffGroup} />
          : <LabelBox order={order} mode={labelsMode} onNotice={onNotice} role={role} />)}

      {/* Непотърсени: waiting at the customer's Econt office since day 3+ (o.pickups, set by the page; Коко / Деивид: only his parcel) */}
      {(order.pickups ?? []).map((p) => (
        <div key={p.group} data-testid="order-pickup" style={{ margin: "10px 0 0", padding: "10px 12px", borderRadius: 10, border: "1px solid #D85A30", background: "rgba(216,90,48,0.14)", fontSize: 13, color: "#F5C4B3" }}>
          <b style={{ color: "#F0997B" }}>📦 НЕПОТЪРСЕНА · ден {p.info.day} в офиса</b>
          {(order.shipments?.length ?? 0) > 1 && <span style={{ color: "rgba(255,255,255,0.5)" }}> · пратка {p.group === "partner" ? "Деивид" : "Коко"}</span>}
          <br />{p.info.office} · от {new Date(p.info.since).toLocaleDateString("bg-BG", { timeZone: "Europe/Sofia", day: "2-digit", month: "2-digit" })}
          <br />{p.info.returnsInDays > 0 ? `Връща се след ~${p.info.returnsInDays} ${p.info.returnsInDays === 1 ? "ден" : "дни"}.` : "Всеки момент се връща."} Звънни на клиента да я вземе.
        </div>
      ))}

      {/* Repeat orders of this customer (badge + banner + group) */}
      {dupHere && dup && <DuplicateStrip group={dup} currentIds={[order.id]} onFocusOrder={onFocusOrder ?? (() => {})} onNotice={onNotice} />}
      {!dupHere && !readOnly && !excluded && siblings.length > 0 && (order.status === "new" || order.status === "confirmed") && (
        <SiblingStrip order={order} siblings={siblings} onFocusOrder={onFocusOrder} onNotice={onNotice} />
      )}


      {/* Phone */}
      <CallButton phone={order.phone} prominent={order.status === "new" && !readOnly && !excluded} onDial={dial.onDial} />
      {/* E-mail (owner + employee only; the partner view never gets it, lib/partner/orders.ts) */}
      <div style={{ margin: "0 0 12px", fontSize: 14 }}>
        {order.email
          ? <EmailLink email={order.email} style={{ color: "#85B7EB", textDecoration: "none", wordBreak: "break-all" }} />
          : <span style={{ color: "rgba(255,255,255,0.35)" }}>✉ няма имейл</span>}
      </div>

      {/* Details */}
      <div style={{ fontSize: 13, color: "rgba(255,255,255,0.75)", lineHeight: 1.7 }}>
        {staffPart && (
          <div data-testid="staff-mixed-note" style={{ margin: "0 0 6px", padding: "6px 10px", borderRadius: 8, background: "rgba(201,167,245,0.10)", border: "0.5px solid rgba(201,167,245,0.4)", color: "#E9D5FF", fontSize: 12 }}>
            {staffPart.parts ? (<>
              <b>Смесена поръчка: потвърди с клиента цялата поръчка.</b> Тръгва в две пратки; в „За изпълнение“ получаваш само своята.
              {staffPart.parts.map((p) => (
                <div key={p.who} style={{ marginTop: 3, color: p.mine ? "#E9D5FF" : "rgba(233,213,255,0.7)" }}>
                  {p.mine ? "Твоята пратка" : `Пратка ${p.who}`}: {p.items} · €{p.amount.toFixed(2)}
                </div>
              ))}
            </>) : <>Смесена поръчка: тук е само твоята пратка и твоят наложен платеж. Другата пратка е на {staffPart.other} и се праща отделно.</>}
          </div>
        )}
        <OrderItemsList items={order.items ?? []} />
        <div style={{ color: "#fff" }}>{ro ? (isRoOfficeMethod(order.shipping_method) ? "Locker / офис на Speedy (Румъния)" : "Куриер до адрес (Румъния)") : (order.shipping_method || (order.courier === "home" ? "Еконт до адрес" : "Еконт до офис"))} — {order.address ? <NoObf text={order.address} /> : "—"}{order.city ? `, ${order.city}` : ""}{ro && order.post_code ? `, ${order.post_code}` : ""}</div>
        {showBreakdown && (
          <div style={{ fontSize: 12, color: "rgba(255,255,255,0.5)", marginTop: 2, display: "flex", gap: 14, flexWrap: "wrap" }}>
            <span>Стока: <span style={{ color: "rgba(255,255,255,0.8)" }}>{money(codSub!)}</span></span>
            {opoOff > 0 && <span>1+1: <span style={{ color: "#97C459" }}>−{money(opoOff)}</span></span>}
            {cardOff > 0 && <span>Отстъпка карта −5%: <span style={{ color: "#97C459" }}>−{money(cardOff)}</span></span>}
            <span>Доставка: <span style={{ color: "rgba(255,255,255,0.8)" }}>{codShip > 0 ? money(codShip) : "—"}</span></span>
          </div>
        )}
        {ro ? (
          <RoPaymentLine paid={cardMoney} total={totalLabel} paidAt={order.paid_at ? fmtDate(order.paid_at) : null} />
        ) : cardMoney ? (
          <PaidCardCollectLine zero="0" paidAmount={totalLabel} paidAt={order.paid_at ? fmtDate(order.paid_at) : null} />
        ) : cardMissing ? (
          <CardMoneyMissingLine total={totalLabel} />
        ) : (
          <div style={{ color: "#fff", fontWeight: 500 }}>{totalLabel}<span style={{ color: "rgba(255,255,255,0.4)", fontWeight: 400, fontSize: 12 }}> · {order.payment_method === "card" ? "карта, още не е платено" : "наложен платеж"}</span></div>
        )}
        {!staffView && (order.utm_source || order.utm_campaign || order.fbclid) && (
          <div data-testid="order-attribution" style={{ marginTop: 4, fontSize: 12, color: "rgba(255,255,255,0.55)" }}>
            ◎ Източник: <span style={{ color: "#fff" }}>{[order.utm_source, order.utm_medium].filter(Boolean).join(" / ") || (order.fbclid ? "Meta (fbclid)" : "—")}</span>
            {order.utm_campaign ? <> · кампания <span style={{ color: "#fff" }}>{order.utm_campaign}</span></> : null}
            {order.fbclid ? <span title={order.fbclid}> · fbclid ✓</span> : null}
          </div>
        )}
        {order.promo_code && (
          <div style={{ marginTop: 4, fontSize: 12, color: "#C0DD97" }}>
            ◈ Промо код: <span style={{ fontFamily: "monospace", color: "#fff", letterSpacing: "0.04em" }}>{order.promo_code}</span>
            {order.promo_discount ? <span style={{ color: "rgba(255,255,255,0.5)" }}> · отстъпка −{money(Number(order.promo_discount))}</span> : null}
          </div>
        )}
        {order.email_confirmed_at ? (
          <div data-testid="email-confirmed" style={{ marginTop: 6, padding: "6px 10px", borderRadius: 6, background: "#173404", color: "#C0DD97", fontSize: 13, fontWeight: 600 }}>
            ✓ Потвърдена от КЛИЕНТА по имейл (с бутона в имейла, не от служител) · {sofiaDateTime(order.email_confirmed_at)} – не звънете
          </div>
        ) : order.confirm_email_sent_at ? (
          <div data-testid="email-sent" style={{ marginTop: 4, fontSize: 12, color: "#85B7EB" }}>
            ✉ Имейл за потвърждение изпратен на {sofiaDateTime(order.confirm_email_sent_at)}{order.status === "new" ? " · още не е потвърдил" : ""}
          </div>
        ) : null}
        {order.partner_mark && <PartnerMarkBadge id={order.id} status={order.status} mark={order.partner_mark} onNotice={onNotice} />}
        {!staffView && order.status === "new" && !excluded && hoursOpen !== null && (
          <div style={{ color: hoursOpen > 24 ? "#F09595" : "rgba(255,255,255,0.4)", fontSize: 11, marginTop: 4 }}>
            ⏱ отворена преди {Math.floor(hoursOpen)}ч{hoursOpen > 24 ? " · заседнала" : ""}
          </div>
        )}
        {isReturn(order.status) && (
          <div style={{ fontSize: 12, marginTop: 4 }}>
            {order.return_kind === "uncollected" ? (
              <span style={{ color: "#F0997B" }}>↩ Непотърсена{order.return_dwell_days != null ? ` · върната след ${order.return_dwell_days} дни` : ""}</span>
            ) : order.return_kind === "refused" ? (
              <span style={{ color: "rgba(255,255,255,0.6)" }}>↩ Върната след преглед{order.return_dwell_days != null ? ` · след ${order.return_dwell_days} дни` : ""}</span>
            ) : (
              <span style={{ color: "rgba(255,255,255,0.5)" }}>↩ Върната{order.return_dwell_days != null ? ` · след ${order.return_dwell_days} дни` : " · класифицира се на следващия Econt синх."}</span>
            )}
          </div>
        )}
        {complaint && (
          <div style={{ fontSize: 12, marginTop: 5, background: "rgba(240,153,123,0.1)", border: "0.5px solid rgba(240,153,123,0.4)", borderRadius: 8, padding: "7px 10px", lineHeight: 1.6 }}>
            <span style={{ color: "#F0997B" }}>
              ⚠ Рекламация · {complaintStateLabel(order.complaint_state)}
              {order.complaint_at ? ` · ${fmtDate(order.complaint_at)}` : ""}
            </span>
            <br />
            <span style={{ color: "rgba(255,255,255,0.6)" }}>
              {/* turnover: never for Коко / Деивид (as the Рекламации summary on top); the prices of the order they do see */}
              {staffView ? null : complaintMoney > 0
                ? <>върнати пари <b style={{ color: "#fff" }}>{money(complaintMoney)}</b> · извадени от оборота</>
                : <>парите остават при нас · оборотът не се променя</>}
              {order.complaint_restocked_at ? `${staffView ? "" : " · "}стоката е в наличност` : `${staffView ? "" : " · "}стоката още не е върната в склад`}
            </span>
            {order.complaint_reason && (
              <>
                <br />
                <span style={{ color: "rgba(255,255,255,0.75)" }}>„{order.complaint_reason}“</span>
              </>
            )}
          </div>
        )}
        {plan && old3 && !staffView && (
          <div data-testid="call-plan" style={{ fontSize: 12.5, marginTop: 5 }}>
            <span data-testid="old-3-days" style={{ background: "#A32D2D", color: "#fff", fontWeight: 800, padding: "1px 8px", borderRadius: 20, whiteSpace: "nowrap" }}>3+ дни</span>
          </div>
        )}
      </div>

      {/* Notes — always visible, every status; seen by owner AND employee */}
      <div style={{ marginTop: 14 }}>
        {hasNotes && (
          <div style={{ background: "rgba(250,199,117,0.1)", border: "0.5px solid rgba(250,199,117,0.35)", borderRadius: 8, padding: "10px 12px", marginBottom: excluded ? 0 : 8 }}>
            <div style={{ color: "#FAC775", fontSize: 10, letterSpacing: "0.14em", textTransform: "uppercase", marginBottom: 6 }}>
              {noteCount > 1 ? "Бележки" : "Бележка"}
            </div>
            {creationNote && (
              <div style={{ color: "#fff", fontSize: 13, lineHeight: 1.55 }}>
                <NoObf text={creationNote} />
                <span style={{ color: "rgba(250,199,117,0.7)", fontSize: 10, marginLeft: 8, textTransform: "uppercase", letterSpacing: "0.08em" }}>от създаването</span>
              </div>
            )}
            {commentLines.map((ln, i) => {
              const { stamp, text } = splitNote(ln);
              const first = i === 0 && !creationNote;
              return (
                <div key={i} style={{ color: "rgba(255,255,255,0.9)", fontSize: 13, lineHeight: 1.55, marginTop: first ? 0 : 5, paddingTop: first ? 0 : 5, borderTop: first ? "none" : "0.5px solid rgba(255,255,255,0.08)" }}>
                  {stamp && <span style={{ color: "rgba(255,255,255,0.4)", fontSize: 11, marginRight: 6 }}>{stamp}</span>}
                  <NoObf text={text} />
                </div>
              );
            })}
          </div>
        )}
        {!excluded && !readOnly && (
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addNote(); } }}
              placeholder="Добави коментар…"
              style={{ flex: 1, background: "rgba(255,255,255,0.04)", border: "0.5px solid rgba(255,255,255,0.1)", borderRadius: 8, padding: "8px 12px", color: "#fff", fontSize: 12 }}
            />
            {noteDraft.trim() && (
              <button disabled={pending} onClick={addNote} style={{ background: "rgba(250,199,117,0.15)", border: "0.5px solid rgba(250,199,117,0.4)", color: "#FAC775", fontSize: 12, padding: "8px 14px", borderRadius: 8, cursor: "pointer", whiteSpace: "nowrap" }}>Добави</button>
            )}
          </div>
        )}
      </div>

      {/* Controls — single flow, one action set per stage */}
      {readOnly ? (
        <div style={{ borderTop: "0.5px solid rgba(255,255,255,0.08)", marginTop: 14, paddingTop: 12 }}>
          <span style={{ color: pendingPay || viewOnly ? "#FAC775" : "rgba(255,255,255,0.45)", fontSize: 12 }}>
            {viewOnly
              ? `${staffPart?.other ?? "Деивид"} звъни: смесената поръчка я потвърждава той. Твоята пратка идва в „За изпълнение“, щом поръчката е потвърдена.`
              : pendingPay
              ? "Клиентът още не е платил - резервирана наличност, изтича автоматично"
              : "Плащането с карта не е завършено - не е поръчка, наличността е върната"}
          </span>
        </div>
      ) : excluded ? (
        <div style={{ borderTop: "0.5px solid rgba(255,255,255,0.08)", marginTop: 14, paddingTop: 12, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
          <span style={{ color: "rgba(255,255,255,0.5)", fontSize: 12, lineHeight: 1.6 }}>
            Маркирана като фалшива/тестова{fakeMark ? ` · ${whoName(fakeMark.changed_by_email)} · ${fmtDate(fakeMark.changed_at)}` : ""}{fakeWhy ? ` · причина: ${fakeWhy}` : ""}
            <br />
            <span style={{ color: "rgba(255,255,255,0.35)" }}>{staffView ? "" : "не се брои в оборота и наличността · "}с „Върни“ става пак „{badge.label}“</span>
          </span>
          <button disabled={pending} onClick={() => run(() => restoreFake(order.id))} style={outlineBtn("#97C459", "#97C459")}>↩ Върни</button>
        </div>
      ) : (
        <div style={{ borderTop: "0.5px solid rgba(255,255,255,0.08)", marginTop: 14, paddingTop: 12, display: "flex", flexDirection: "column", gap: 12 }}>
          {ro && <div style={{ color: "rgba(255,213,0,0.65)", fontSize: 11 }}>🇷🇴 Всяко действие тук праща имейл на румънски на клиента ({order.email || "няма имейл"}).</div>}
          {cancelStep === "closed" && order.status === "new" && (
            <>
              {/* After "📞 Звънни": the same result buttons, highlighted, with the dial time; scrolled under the thumb on the return. */}
              <div ref={dial.scrollRef} data-testid="call-result" style={dial.dialedAt ? { display: "flex", flexDirection: "column", gap: 10, background: dial.back ? "rgba(250,199,117,0.12)" : "rgba(250,199,117,0.06)", border: `1px solid ${dial.back ? "#FAC775" : "rgba(250,199,117,0.35)"}`, borderRadius: 12, padding: 12 } : { display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ color: dial.dialedAt ? "#FAC775" : "rgba(255,255,255,0.4)", fontSize: dial.dialedAt ? 12 : 10, letterSpacing: "0.16em", textTransform: "uppercase", fontWeight: dial.dialedAt ? 700 : 400 }}>
                {dial.dialedAt ? `📞 Звъннато в ${sofiaHM(dial.dialedAt)} · как мина?` : "Резултат от обаждането"}
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button disabled={pending} onClick={() => run(() => confirmOrder(order.id, seen), "confirmed")} style={primaryBtn}>✓ Потвърди</button>
                {/* owner 09.12.2026: always on, any time, as often as needed - every press +1 and the time */}
                <button data-testid="no-answer-btn" disabled={pending || noAnsBusy} onClick={pressNoAnswer} style={{ ...outlineBtn("#854F0B", "#FAC775"), opacity: noAnsBusy ? 0.6 : 1 }}>{noAnsBusy ? "Записвам…" : `✆ Не вдига (${attemptsN})`}</button>
                <button data-testid="refuse-btn" onClick={() => setCancelStep("refused")} style={outlineBtn("#A32D2D", "#F09595")}>✕ Отказана</button>
                {/* the existing "Грешен / невалиден номер" cancel; a card-paid order goes through the ДА / НЕ question so the refund warning is seen */}
                {dial.dialedAt && <button disabled={pending} onClick={() => (paidCard ? setCancelStep("wrong_number") : doCancel("wrong_number", ""))} style={outlineBtn("rgba(255,255,255,0.3)", "rgba(255,255,255,0.75)")}>⌀ Грешен номер</button>}
              </div>
              </div>
              <div>{fakeLink}</div>
            </>
          )}

          {cancelStep === "closed" && order.status === "confirmed" && autoLabels.length > 0 && !manualTrack && (
            <>
              <div style={{ color: "rgba(255,255,255,0.4)", fontSize: 10, letterSpacing: "0.16em", textTransform: "uppercase" }}>Пакетиране и изпращане</div>
              {/* the label was made by the system (04.12.2026): nothing to type; Econt's acceptance makes the order "Изпратена" by itself */}
              <div data-testid="auto-label-note" style={{ display: "flex", gap: 8, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
                <span style={{ color: "#97C459", fontSize: 13 }}>
                  ✓ Товарителница {autoLabels.join(" + ")} е създадена автоматично. Принтирай я от пратката горе; поръчката става „Изпратена“ сама, щом Еконт приеме пратката.
                </span>
                <button onClick={() => setCancelStep("refused")} style={outlineBtn("#A32D2D", "#F09595")}>Откажи</button>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                <button type="button" onClick={() => setManualTrack(true)} style={{ background: "none", border: "none", padding: 0, color: "rgba(255,255,255,0.4)", fontSize: 11, textDecoration: "underline", cursor: "pointer" }}>изпратена с друга товарителница? въведи тракинг ръчно</button>
                {fakeLink}
              </div>
            </>
          )}

          {cancelStep === "closed" && order.status === "confirmed" && (autoLabels.length === 0 || manualTrack) && (
            <>
              <div style={{ color: "rgba(255,255,255,0.4)", fontSize: 10, letterSpacing: "0.16em", textTransform: "uppercase" }}>Пакетиране и изпращане</div>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <input value={tracking} onChange={(e) => setTracking(e.target.value)} placeholder={ro ? "AWB номер на румънския куриер…" : "Тракинг номер от Еконт…"} style={{ flex: 1, minWidth: 150, background: "rgba(255,255,255,0.04)", border: "0.5px solid rgba(255,255,255,0.12)", borderRadius: 8, padding: "8px 12px", color: "#fff", fontSize: 13 }} />
                {ro && <input value={trackUrl} onChange={(e) => setTrackUrl(e.target.value)} placeholder="Линк за проследяване (празно = Speedy с AWB)" style={{ flex: 1, minWidth: 150, background: "rgba(255,255,255,0.04)", border: "0.5px solid rgba(255,255,255,0.12)", borderRadius: 8, padding: "8px 12px", color: "#fff", fontSize: 13 }} />}
                <button disabled={pending} onClick={() => run(() => (ro ? shipRoOrder(order.id, tracking, trackUrl) : shipOrder(order.id, tracking, seen)), "shipped")} style={primaryBtn}>Маркирай изпратена</button>
                <button onClick={() => setCancelStep("refused")} style={outlineBtn("#A32D2D", "#F09595")}>Откажи</button>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                <span style={{ color: "#FAC775", fontSize: 11 }}>{ro ? "⚠ без AWB не може да стане изпратена · AWB се въвежда ръчно" : "⚠ без тракинг не може да стане изпратена"}</span>
                {fakeLink}
              </div>
            </>
          )}

          {cancelStep === "closed" && order.status === "shipped" && (
            <>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                <span style={{ color: "rgba(255,255,255,0.45)", fontSize: 12 }}>{ro ? `AWB ${order.tracking_number} · следи се ръчно (няма автоматична проверка при румънския куриер)` : `Тракинг ${order.tracking_number} · чака Еконт да потвърди взимане`}</span>
                <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button disabled={pending} onClick={() => run(() => markCompleted(order.id, seen), "completed")} style={ro ? primaryBtn : outlineBtn("rgba(255,255,255,0.2)", "rgba(255,255,255,0.6)")}>{ro ? "Доставена" : "Ръчно завършена"}</button>
                  <button disabled={pending} onClick={() => run(() => markReturned(order.id, seen))} style={outlineBtn("#A32D2D", "#F09595")}>Върната / невзета</button>
                </span>
              </div>
            </>
          )}

          {cancelStep === "closed" && order.status === "returning" && (
            // Owner 12.12.2026: a return goes back in stock only after someone checks the piece. "На рафта" = +units, "Брак" = nothing
            // back; both are written to Инвентар → История.
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
              <span style={{ color: "#FAC775", fontSize: 12 }}>
                {order.return_received_at
                  ? `📦 Върната — чака проверка · при нас от ${fmtDate(order.return_received_at)}`
                  : `⏳ Чака да я получа обратно от ${ro ? "куриера" : "Еконт"}`}
              </span>
              <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button disabled={pending} onClick={() => { if (confirm("Стоката е проверена и цяла: връщам я в наличност (+1 за всеки артикул)?")) run(() => decideReturn(order.id, "shelf")); }} style={primaryBtn}>На рафта</button>
                <button disabled={pending} onClick={() => { if (confirm("Брак: стоката НЕ се връща в наличност. Сигурен ли си?")) run(() => decideReturn(order.id, "scrap")); }} style={outlineBtn("#A32D2D", "#F09595")}>Брак</button>
              </span>
            </div>
          )}

          {cancelStep === "closed" && order.status === "restocked" && (
            <span style={{ color: "#97C459", fontSize: 12 }}>
              {order.restocked_source === "scrap" ? "✓ Проверена · брак (не е върната в наличност)" : "✓ Взета · стоката е върната в наличност"}
              {order.restocked_at ? ` · ${fmtDate(order.restocked_at)}` : ""}
              {order.restocked_source === "cron" ? " · авто от Еконт" : order.restocked_source === "button" ? " · ръчно" : ""}
            </span>
          )}

          {/* Рекламация — доставена поръчка, която клиентът връща. Статусът остава
              „Завършена“ (пратката наистина е доставена); сумата излиза от оборота. */}
          {cancelStep === "closed" && (order.status === "completed" || complaint) && (
            complaintStep === "form" ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 9, background: "rgba(240,153,123,0.07)", border: "0.5px solid rgba(240,153,123,0.35)", borderRadius: 10, padding: "12px 14px" }}>
                <span style={{ color: "#F0997B", fontSize: 10, letterSpacing: "0.16em", textTransform: "uppercase" }}>{complaint ? "Поправи рекламацията" : "Нова рекламация · върната пратка"}</span>
                <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                  <span style={{ color: "rgba(255,255,255,0.5)", fontSize: 11 }}>Какво правим</span>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {([
                      ["open",     "Още не е ясно"],
                      ["resolved", "Връщам парите"],
                      ["replaced", "Замяна · нова стока"],
                      ["rejected", "Не приемам"],
                    ] as [ComplaintOutcome, string][]).map(([k, lbl]) => (
                      <button
                        key={k}
                        onClick={() => {
                          setComplaintOutcome(k);
                          // Замяна / отказ = нищо не излиза от оборота; при замяна счупената
                          // стока не се връща в наличност.
                          if (k === "replaced" || k === "rejected") { setComplaintAmt("0"); setComplaintRestock(false); }
                          if (k === "resolved") setComplaintAmt("");
                        }}
                        style={{
                          padding: "6px 11px", borderRadius: 7, fontSize: 12, cursor: "pointer",
                          border: `1px solid ${complaintOutcome === k ? "#F0997B" : "rgba(255,255,255,0.14)"}`,
                          background: complaintOutcome === k ? "rgba(240,153,123,0.15)" : "rgba(255,255,255,0.04)",
                          color: complaintOutcome === k ? "#F0997B" : "rgba(255,255,255,0.6)",
                        }}
                      >{lbl}</button>
                    ))}
                  </div>
                </div>
                <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <span style={{ color: "rgba(255,255,255,0.5)", fontSize: 11 }}>Върната сума {ro ? "(лей)" : "(евро)"} · празно = стоката без доставката ({money(complaintGoods)})</span>
                  <input
                    value={complaintAmt}
                    onChange={(e) => setComplaintAmt(e.target.value)}
                    inputMode="decimal"
                    placeholder={complaintGoods.toFixed(2)}
                    style={{ background: "rgba(0,0,0,0.3)", border: "0.5px solid rgba(255,255,255,0.18)", borderRadius: 8, color: "#fff", fontSize: 13, padding: "8px 10px", maxWidth: 180 }}
                  />
                </label>
                <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <span style={{ color: "rgba(255,255,255,0.5)", fontSize: 11 }}>Причина (по желание)</span>
                  <textarea
                    value={complaintReason}
                    onChange={(e) => setComplaintReason(e.target.value)}
                    rows={2}
                    placeholder="дефект, не му стана, отказ в 14 дни…"
                    style={{ background: "rgba(0,0,0,0.3)", border: "0.5px solid rgba(255,255,255,0.18)", borderRadius: 8, color: "#fff", fontSize: 13, padding: "8px 10px", resize: "vertical" }}
                  />
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 8, color: "rgba(255,255,255,0.7)", fontSize: 12, cursor: "pointer" }}>
                  <input type="checkbox" checked={complaintRestock} onChange={(e) => setComplaintRestock(e.target.checked)} />
                  Стоката е при мен — върни я в наличност (+1){order.complaint_restocked_at ? " · вече е върната, не се вдига втори път" : ""}
                </label>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <button
                    disabled={pending}
                    onClick={() => run(async () => {
                      const raw = complaintAmt.trim().replace(",", ".");
                      const amt = raw === "" ? null : Number(raw);
                      if (amt != null && (!Number.isFinite(amt) || amt < 0)) return "Сумата не е валидна.";
                      const err = await openComplaint(order.id, amt, complaintReason, complaintRestock, complaintOutcome);
                      if (!err) { setComplaintStep("closed"); setComplaintAmt(""); setComplaintReason(""); }
                      return err;
                    })}
                    style={primaryBtn}
                  >Запази рекламацията</button>
                  <button onClick={() => setComplaintStep("closed")} style={backLink}>← назад</button>
                </div>
                <span style={{ color: "rgba(255,255,255,0.35)", fontSize: 11, lineHeight: 1.5 }}>
                  Поръчката остава „Завършена“ (пратката е доставена){staffView ? "" : complaintOutcome === "replaced" || complaintOutcome === "rejected"
                    ? " · нищо не излиза от оборота — парите остават у нас"
                    : " · сумата се изважда от оборота по датата на рекламацията"}
                  {cardMoney && complaintOutcome !== "replaced" && complaintOutcome !== "rejected" ? " · парите по карта се връщат ръчно в Stripe" : ""}
                  {complaintOutcome === "replaced" ? " · новата стока се праща като отделна поръчка със сума 0" : ""}
                </span>
              </div>
            ) : complaint ? (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {COMPLAINT_STATES.filter((st) => st.key !== (order.complaint_state ?? "open")).map((st) => (
                    <button key={st.key} disabled={pending} onClick={() => run(() => setComplaintState(order.id, st.key as ComplaintOutcome))} style={pillBtn}>{st.label}</button>
                  ))}
                </span>
                <span style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                  <button onClick={() => { setComplaintAmt(order.complaint_amount != null ? String(order.complaint_amount) : ""); setComplaintReason(order.complaint_reason ?? ""); setComplaintRestock(!!order.complaint_restocked_at); setComplaintOutcome((order.complaint_state as ComplaintOutcome) ?? "open"); setComplaintStep("form"); }} style={backLink}>поправи</button>
                  <button
                    disabled={pending}
                    onClick={() => {
                      if (!window.confirm(staffView ? "Да махна рекламацията?" : "Да махна рекламацията? Сумата се връща в оборота.")) return;
                      run(() => clearComplaint(order.id));
                    }}
                    style={backLink}
                  >махни рекламацията</button>
                </span>
              </div>
            ) : (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                <span style={{ color: "rgba(255,255,255,0.35)", fontSize: 12 }}>Доставена · ако клиентът я върне, заведи рекламация</span>
                <button onClick={() => { setComplaintAmt(""); setComplaintReason(""); setComplaintRestock(true); setComplaintStep("form"); }} style={outlineBtn("#A32D2D", "#F09595")}>⚠ Рекламация</button>
              </div>
            )
          )}

          {/* Отказ (owner 04.12.2026): no reason any more - one question "Сигурни ли сте?" ДА / НЕ */}
          {cancelStep !== "closed" && (
            <div data-testid="cancel-confirm" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {paidCard && (testPay
                ? <span style={{ color: "#FAC775", fontSize: 12 }}>⚠ Тестово плащане с карта (Stripe test mode) - отказът НЕ връща пари през Stripe и НЕ праща имейл на клиента.</span>
                : <span style={{ color: "#FAC775", fontSize: 12 }}>⚠ Платена с карта - отказът връща сумата автоматично през Stripe{ro ? " и праща на клиента имейл на румънски" : ""}.</span>)}
              <span style={{ color: "#F09595", fontSize: 14, fontWeight: 700 }}>Сигурни ли сте, че отказвате поръчката?</span>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button disabled={pending} onClick={() => doCancel(cancelStep, "")} style={{ ...outlineBtn("#A32D2D", "#fff"), background: "#A32D2D", fontWeight: 700 }}>ДА</button>
                <button disabled={pending} onClick={() => setCancelStep("closed")} style={outlineBtn("rgba(255,255,255,0.3)", "rgba(255,255,255,0.85)")}>НЕ</button>
              </div>
              {pending && <span style={{ color: "#FAC775", fontSize: 12 }}>Записвам отказа…</span>}
            </div>
          )}

          {error && <p style={{ color: "#F09595", fontSize: 12, margin: 0 }}>{error}</p>}
        </div>
      )}

      {/* History of the order (every role that sees the order; the page already cut the orders to the role's scope) */}
      {log && log.length > 0 && (
        <details style={{ border: "0.5px solid #185FA5", background: "rgba(24,95,165,0.1)", borderRadius: 8, marginTop: 14, padding: "10px 14px" }}>
          <summary style={{ color: "#85B7EB", fontSize: 10, letterSpacing: "0.16em", textTransform: "uppercase", cursor: "pointer" }}>История · {log.length} {log.length === 1 ? "промяна" : "промени"}</summary>
          <div style={{ display: "flex", flexDirection: "column", gap: 7, fontFamily: "monospace", fontSize: 11.5, color: "rgba(255,255,255,0.7)", marginTop: 9 }}>
            {log.map((l, i) => isEmailConfirm(l) ? (<div key={i}><span style={{ color: "rgba(255,255,255,0.4)" }}>{shortWhen(l.changed_at)}</span> · <span style={{ color: "#5DCAA5" }}>{EMAIL_CONFIRM_TEXT}</span></div>) : (<div key={i}><span style={{ color: "rgba(255,255,255,0.4)" }}>{role === "owner" && l.old_status === "не вдига" ? secWhen(l.changed_at) : shortWhen(l.changed_at)}</span> · <span style={{ color: "#5DCAA5" }}>{actionText(l)}</span> · <span style={{ color: "#FAC775" }}>{whoName(l.changed_by_email)}</span></div>))}
          </div>
          {attemptTimes.length > 0 && (
            <div style={{ marginTop: 10, paddingTop: 9, borderTop: "0.5px solid rgba(133,183,235,0.25)" }}>
              <div style={{ color: "#85B7EB", fontSize: 11, marginBottom: 4 }}>{role === "owner" ? "Опити „Не вдига“ · кой и точен час" : "Опити „Не вдига“ · ден и час"}</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 4, fontFamily: "monospace", fontSize: 11.5, color: "rgba(255,255,255,0.7)" }}>
                {/* owner 08.12.2026: only the owner sees the second and the presser; Коко / Деивид keep day + hh:mm */}
                {(role === "owner" ? noAnswerOwnerLines(attemptTimes, log) : attemptLines(attemptTimes)).map((s, i) => (<div key={i} data-testid="no-answer-attempt">· {s}</div>))}
              </div>
            </div>
          )}
        </details>
      )}
    </div>
  );
}

/**
 * "Този клиент има още 1 отворена поръчка" + "✕ Махни тази поръчка" (owner 07.12.2026): for every role on the board, Коко / Деивид
 * included (the server action re-checks that the order is his). Asks "Сигурни ли сте?" first. Same action as the 72 h duplicate strip:
 * cancelled as a duplicate, the stock goes back, the customer gets NO e-mail. A card-paid order is refused (it needs the refund path).
 */
function SiblingStrip({ order, siblings, onFocusOrder, onNotice }: {
  order: AdminOrder; siblings: AdminOrder[]; onFocusOrder?: (ref: string) => void; onNotice?: (msg: string) => void;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const paid = isPaidCard(order);
  const remove = () => {
    const ref = order.order_ref ?? `#${order.id}`;
    if (!window.confirm(`Сигурни ли сте, че искате да махнете поръчка ${ref} като дубликат?\n\nОстава другата поръчка на клиента. Наличността се връща. Клиентът НЕ получава имейл.`)) return;
    start(async () => {
      setError("");
      try { const e = await cancelAsDuplicate(order.id); if (e) { setError(e); onNotice?.(e); } }
      catch (e) { setError(e instanceof Error ? e.message : "Възникна грешка. Опитай пак."); }
    });
  };
  const link = { background: "none", border: "none", padding: 0, cursor: "pointer", color: "#85B7EB", fontFamily: "monospace", fontSize: 12, textDecoration: "underline" } as const;
  return (
    <div data-testid="sibling-strip" style={{ margin: "10px 0 2px", background: "rgba(250,199,117,0.08)", border: "0.5px solid rgba(250,199,117,0.45)", borderRadius: 10, padding: "9px 12px", display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
      <span style={{ color: "#FAC775", fontSize: 12, flex: "1 1 220px" }}>
        ⚠ Този клиент има още {siblings.length} {siblings.length === 1 ? "отворена поръчка" : "отворени поръчки"}:{" "}
        {siblings.map((o, i) => (
          <span key={o.id}>{i > 0 && ", "}<button type="button" style={link} onClick={() => o.order_ref && onFocusOrder?.(o.order_ref)}>{o.order_ref ?? `#${o.id}`}</button>{" "}
            <span style={{ color: "rgba(255,255,255,0.5)" }}>({o.status === "new" ? "за обаждане" : "за изпълнение"})</span></span>
        ))}
      </span>
      {paid
        ? <span style={{ color: "rgba(255,255,255,0.4)", fontSize: 11 }}>платена с карта: откажи я отделно</span>
        : <button type="button" disabled={pending} onClick={remove} data-testid="sibling-remove"
            style={{ border: "0.5px solid #A32D2D", color: "#F09595", background: "transparent", fontSize: 12, padding: "6px 11px", borderRadius: 8, cursor: "pointer", opacity: pending ? 0.6 : 1 }}>
            {pending ? "…" : "✕ Махни тази поръчка"}
          </button>}
      {error && <p style={{ color: "#F09595", fontSize: 12, margin: 0, flexBasis: "100%" }}>{error}</p>}
    </div>
  );
}
