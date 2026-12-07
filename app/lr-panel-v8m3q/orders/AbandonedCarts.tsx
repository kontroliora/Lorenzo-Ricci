"use client";
import { useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { CreateOrderForm } from "./CreateOrderForm";
import { markCartCall, setCartNote } from "./cart-actions";
import { cartSection, cartCallClosed, fmtAgo, CART_KEEP_DAYS, CART_MAX_NO_ANSWER, type AbandonedCart, type CartCallState } from "@/lib/abandoned-carts";
import { callScript, telOf } from "@/lib/call-carts";
import { whoName } from "@/lib/admin-names";
import type { StuckSummary } from "@/lib/checkout-events";

const FIELD_BG: Record<string, string> = { name: "имена", phone: "телефон", email: "имейл", city: "град", postCode: "пощенски код", officeAddress: "офис / адрес", county: "județ", address: "адрес" };
const flag = (m: string) => (m === "ro" ? "🇷🇴" : "BG");

/** Where customers stopped in the checkout (last 24 h): which fields refused the submit, which server refusals, which network failures. */
function StuckStrip({ stuck }: { stuck: StuckSummary }) {
  if (stuck.total === 0) return <div data-testid="stuck-strip" style={{ color: "rgba(255,255,255,0.4)", fontSize: 12 }}>Засядания в чекаута за 24 ч: няма записани.</div>;
  return (
    <div data-testid="stuck-strip" style={{ border: "0.5px solid rgba(240,149,149,0.4)", background: "rgba(240,149,149,0.06)", borderRadius: 12, padding: "12px 16px", display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ color: "#F09595", fontSize: 12, fontWeight: 500 }}>Засядания в чекаута · последните 24 ч · {stuck.total}</div>
      {stuck.byField.length > 0 && <div style={{ color: "rgba(255,255,255,0.75)", fontSize: 12, lineHeight: 1.6 }}>Не са минали заради поле: {stuck.byField.map((f) => `${flag(f.market)} ${FIELD_BG[f.field] ?? f.field} ×${f.n}`).join(" · ")}</div>}
      {stuck.byServer.length > 0 && <div style={{ color: "rgba(255,255,255,0.75)", fontSize: 12, lineHeight: 1.6 }}>Сървърът е отказал: {stuck.byServer.map((s) => `${flag(s.market)} ${s.code} ×${s.n}`).join(" · ")}</div>}
      {stuck.network > 0 && <div style={{ color: "rgba(255,255,255,0.75)", fontSize: 12 }}>Проблем с връзката: ×{stuck.network}</div>}
    </div>
  );
}

// "Изоставени колички" (Bulgaria): carts whose owner typed a phone in the checkout and did not order. The staff phones them and logs
// the result; "не иска", "грешен номер" and the 3rd "не вдига" make a cart disappear for good, an order by the same phone / e-mail makes it vanish by
// itself (decided on the server, lib/abandoned-carts.ts). Two lists: left 1-24 h ago, and "Пропуснати" (older).

const dateFmt = (iso: string) =>
  new Date(iso).toLocaleString("bg-BG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Sofia" });

const outline = (border: string, fg: string): React.CSSProperties => ({
  background: "transparent", border: `0.5px solid ${border}`, color: fg, borderRadius: 20, padding: "8px 14px", fontSize: 12, cursor: "pointer",
});

function CartCard({ cart, now, onNotice, onLocal, hidePrices = false }: {
  cart: AbandonedCart; now: number; onNotice?: (m: string) => void; hidePrices?: boolean;   // Деивид: no product prices (08.12.2026)
  onLocal: (id: string, patch: { callState: CartCallState; callAttempts: number }) => void;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [formOpen, setFormOpen] = useState(false);   // "Направи поръчка": the manual-order form, filled from this cart
  const tel = telOf(cart.phone);
  const fromCart = { name: cart.name, phone: telOf(cart.phone), email: cart.email, items: cart.items.map((i) => ({ slug: i.slug, name: i.name, quantity: i.quantity })) };

  const log = (outcome: CartCallState) => start(async () => {
    if ((outcome === "declined" || outcome === "wrong_number") && !window.confirm(`${cart.name || cart.phone}: количката изчезва завинаги.`)) return;
    setError("");
    try {
      const err = await markCartCall(cart.id, outcome);
      if (err) { setError(err); onNotice?.(`${cart.name || cart.phone}: ${err}`); return; }
      onLocal(cart.id, { callState: outcome, callAttempts: outcome === "no_answer" ? cart.callAttempts + 1 : cart.callAttempts });
      if (outcome === "will_order") setFormOpen(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Възникна грешка. Опитай пак.");
    }
  });

  const stateBadge = cart.callState === "will_order"
    ? { text: `Поръча по телефона – чака се поръчката${cart.lastCallAt ? ` · ${dateFmt(cart.lastCallAt)}` : ""}`, bg: "rgba(151,196,89,0.14)", fg: "#97C459" }
    : cart.callState === "no_answer"
      ? { text: `Не вдига · ${cart.callAttempts} от ${CART_MAX_NO_ANSWER}`, bg: "rgba(250,199,117,0.14)", fg: "#FAC775" }
      : null;

  return (
    <div data-testid="abandoned-cart" style={{ background: "rgba(125,142,163,0.12)", border: "2px dashed rgba(133,160,195,0.55)", borderRadius: 14, padding: "0 18px 16px", display: "flex", flexDirection: "column", gap: 12, overflow: "hidden" }}>
      <div style={{ margin: "0 -18px", background: "#33465c", color: "#fff", textAlign: "center", fontSize: 13, fontWeight: 800, letterSpacing: "0.04em", padding: "8px 10px" }}>🛒 ИЗОСТАВЕНА КОЛИЧКА — НЕ Е ПОРЪЧКА</div>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div>
          <div style={{ color: "#fff", fontSize: 15, fontWeight: 500 }}>{cart.name || "Без име"}</div>
          <a href={`tel:${tel}`} style={{ color: "#85B7EB", fontSize: 16, fontWeight: 500, textDecoration: "none" }}>{cart.phone}</a>
        </div>
        <div style={{ textAlign: "right" }}>
          <div style={{ color: "#fff", fontSize: 18, fontWeight: 500 }}>€{cart.subtotal.toFixed(2)}</div>
          <div style={{ color: "rgba(255,255,255,0.5)", fontSize: 12 }}>
            напуснала {fmtAgo(now, cart.updatedAt)} · {dateFmt(cart.updatedAt)}
          </div>
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {cart.items.map((it, i) => (
          <div key={`${it.slug}-${i}`} style={{ display: "flex", alignItems: "center", gap: 10 }}>
            {it.image
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={it.image} alt={it.name} width={48} height={48} style={{ width: 48, height: 48, objectFit: "cover", borderRadius: 8, background: "#fff", flexShrink: 0 }} />
              : <span style={{ width: 48, height: 48, borderRadius: 8, background: "rgba(255,255,255,0.08)", flexShrink: 0 }} aria-hidden />}
            <div style={{ color: "rgba(255,255,255,0.85)", fontSize: 13, lineHeight: 1.4 }}>
              {it.name}{it.quantity > 1 ? ` × ${it.quantity}` : ""}
              {!hidePrices && <span style={{ color: "rgba(255,255,255,0.45)" }}> · €{it.price.toFixed(2)}</span>}
            </div>
          </div>
        ))}
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <span style={{ fontSize: 11, padding: "3px 9px", borderRadius: 20, background: cart.emailedAt ? "rgba(133,183,235,0.14)" : "rgba(255,255,255,0.06)", color: cart.emailedAt ? "#85B7EB" : "rgba(255,255,255,0.55)" }}>
          {cart.emailedAt ? `Имейл за напомняне: изпратен ${dateFmt(cart.emailedAt)}` : cart.email ? "Имейл за напомняне: още не е изпратен" : "Няма имейл · не е получавал напомняне"}
        </span>
        {cart.cardFailedAt && (
          <span title="Опита да плати с карта, плащането изтече или не мина. Предложи наложен платеж." style={{ fontSize: 11, padding: "3px 9px", borderRadius: 20, background: "rgba(240,149,149,0.14)", color: "#F09595" }}>
            Неуспешно плащане с карта · {dateFmt(cart.cardFailedAt)}
          </span>
        )}
        {stateBadge && <span style={{ fontSize: 11, padding: "3px 9px", borderRadius: 20, background: stateBadge.bg, color: stateBadge.fg }}>{stateBadge.text}{cart.callBy ? ` · ${cart.callBy === "партньор" ? "Деивид" : whoName(cart.callBy)}` : ""}</span>}
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <a href={`tel:${tel}`} style={{ background: "#33465c", color: "#fff", borderRadius: 20, padding: "9px 16px", fontSize: 13, fontWeight: 600, textDecoration: "none" }}>📞 Звънни</a>
        <button type="button" onClick={() => setFormOpen(true)} style={outline("rgba(133,183,235,0.6)", "#85B7EB")}>Направи поръчка</button>
      </div>
      <div style={{ color: "rgba(255,255,255,0.45)", fontSize: 11, lineHeight: 1.5 }}>„{callScript(cart.items)}“</div>

      <CartNote cart={cart} onNotice={onNotice} />

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button disabled={pending} onClick={() => log("no_answer")} style={outline("#854F0B", "#FAC775")}>Не вдига</button>
        <button disabled={pending} onClick={() => log("declined")} style={outline("#A32D2D", "#F09595")}>Не иска</button>
        <button disabled={pending} onClick={() => log("will_order")} style={outline("#3B6D11", "#97C459")}>Поръча</button>
        <button disabled={pending} onClick={() => log("wrong_number")} style={outline("rgba(255,255,255,0.3)", "rgba(255,255,255,0.75)")}>Грешен номер</button>
      </div>
      {error && <div role="alert" style={{ color: "#F09595", fontSize: 12 }}>{error}</div>}
      {formOpen && createPortal(<CreateOrderForm fromCart={fromCart} onClose={() => setFormOpen(false)} hidePrices={hidePrices} />, document.body)}
    </div>
  );
}

export function AbandonedCartsView({ carts, now, onNotice, stuck, hidePrices = false }: { carts: AbandonedCart[]; now: number; onNotice?: (m: string) => void; stuck?: StuckSummary | null; hidePrices?: boolean }) {
  // What the screen already knows after a click (the server data catches up on the next refresh): the new state, or gone.
  const [local, setLocal] = useState<Record<string, { callState: CartCallState; callAttempts: number }>>({});
  const merged = carts
    .map((c) => (local[c.id] ? { ...c, ...local[c.id] } : c))
    .filter((c) => !cartCallClosed(c.callState, c.callAttempts));
  const recent = merged.filter((c) => cartSection(c.updatedAt, now) === "recent");
  const missed = merged.filter((c) => cartSection(c.updatedAt, now) === "missed");
  const onLocal = (id: string, patch: { callState: CartCallState; callAttempts: number }) => setLocal((s) => ({ ...s, [id]: patch }));
  const list = (arr: AbandonedCart[]) => arr.map((c) => <CartCard key={c.id} cart={c} now={now} onNotice={onNotice} onLocal={onLocal} hidePrices={hidePrices} />);

  return (
    <>
      <div>
        <div style={{ color: "#fff", fontSize: 20, fontWeight: 800, letterSpacing: "0.08em" }}>ИЗОСТАВЕНИ КОЛИЧКИ</div>
        <div style={{ color: "#F09595", fontSize: 14, fontWeight: 700, marginTop: 2 }}>Не са поръчки. Клиентът НЕ е поръчал.</div>
      </div>
      <div style={{ color: "rgba(255,255,255,0.5)", fontSize: 12, lineHeight: 1.6 }}>
        Клиенти, които са въвели телефон в чекаута и не са поръчали · последните {CART_KEEP_DAYS} дни · по една на телефон.
        „Не иска“, „Грешен номер“ и {CART_MAX_NO_ANSWER}-тото „Не вдига“ ги махат оттук. Ако клиентът поръча (същия телефон или имейл), количката изчезва сама.
      </div>

      {stuck && <StuckStrip stuck={stuck} />}

      <div data-testid="carts-recent" className="flex flex-col gap-4">
        <div style={{ color: "#FAC775", fontSize: 11, letterSpacing: "0.16em", textTransform: "uppercase" }}>Изоставени преди 1–24 часа · {recent.length}</div>
        {recent.length === 0
          ? <div style={{ color: "rgba(255,255,255,0.4)", fontSize: 13, padding: "18px 0" }}>Няма колички за обаждане в момента.</div>
          : list(recent)}
      </div>

      {missed.length > 0 && (
        <div data-testid="carts-missed" className="flex flex-col gap-4 mt-2 pt-4 border-t border-white/6">
          <div style={{ color: "rgba(255,255,255,0.45)", fontSize: 11, letterSpacing: "0.16em", textTransform: "uppercase" }}>Пропуснати · над 24 часа · {missed.length}</div>
          {list(missed)}
        </div>
      )}
    </>
  );
}

/** The note on a cart, shared with the partner (/partner -> Колички): who wrote it and when; editable here too. */
function CartNote({ cart, onNotice }: { cart: AbandonedCart; onNotice?: (m: string) => void }) {
  const [text, setText] = useState(cart.note);
  const [saved, setSaved] = useState(cart.note);
  const [pending, start] = useTransition();
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      {saved && cart.noteAt && (
        <div style={{ fontSize: 11, color: cart.noteBy === "партньор" ? "#C9A96E" : "rgba(255,255,255,0.45)" }}>
          Бележка от {cart.noteBy === "партньор" ? "партньора" : cart.noteBy ?? "панела"} · {dateFmt(cart.noteAt)}
        </div>
      )}
      <div style={{ display: "flex", gap: 8 }}>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={1000} placeholder="Бележка за количката…"
          style={{ flex: 1, background: "rgba(255,255,255,0.05)", border: "0.5px solid rgba(255,255,255,0.15)", borderRadius: 10, color: "#fff", fontSize: 13, padding: "8px 10px", resize: "none" }} />
        <button disabled={pending || text === saved}
          onClick={() => start(async () => { const e = await setCartNote(cart.id, text); if (e) onNotice?.(e); else setSaved(text); })}
          style={{ ...outline("rgba(255,255,255,0.3)", "#fff"), opacity: pending || text === saved ? 0.4 : 1 }}>Запази</button>
      </div>
    </div>
  );
}
