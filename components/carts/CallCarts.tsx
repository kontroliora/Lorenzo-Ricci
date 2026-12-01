"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { agoShort, callScript, orderDraftText, type CallCartApi, type CallCartView } from "@/lib/call-carts";
import { CART_MAX_NO_ANSWER, cartCallClosed, type CartCallState } from "@/lib/abandoned-carts";

// "ИЗОСТАВЕНИ КОЛИЧКИ" at the very bottom of "За пращане днес" (Коко, Деивид; owner, 02.12.2026). It must NEVER look like an order:
// its own colour (grey-blue, dashed border), the big label on every card, no status badges, no Потвърди / Изпрати. Refreshes by itself,
// so a cart whose customer has just ordered (same phone / e-mail) disappears without a reload.
const REFRESH_MS = 30_000;
const money = (n: number) => `€${n.toFixed(2)}`;

const OUTCOMES: { key: CartCallState; label: string; cls: string; confirm?: string }[] = [
  { key: "no_answer", label: "Не вдига", cls: "bg-white text-[#7a4f00] border-[#d9b76a]" },
  { key: "declined", label: "Не иска", cls: "bg-white text-[#8a1f1f] border-[#d99a9a]", confirm: "„Не иска“: количката изчезва завинаги." },
  { key: "will_order", label: "Поръча", cls: "bg-white text-[#1f5e1f] border-[#9cc79c]" },
  { key: "wrong_number", label: "Грешен номер", cls: "bg-white text-[#4a4a4a] border-[#b9b9b9]", confirm: "„Грешен номер“: количката изчезва завинаги." },
];

async function copy(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

export function CallCarts({ api, initial }: { api: CallCartApi; initial: CallCartView[] }) {
  const [carts, setCarts] = useState<CallCartView[]>(initial);
  const [now, setNow] = useState(() => Date.now());
  const [toast, setToast] = useState("");
  const busy = useRef(false);

  const load = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try { setCarts(await api.list()); setNow(Date.now()); } catch { /* keep the last list; next tick tries again */ } finally { busy.current = false; }
  }, [api]);
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === "visible") load(); }, REFRESH_MS);
    const onVis = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", onVis); };
  }, [load]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(""), 2600); return () => clearTimeout(t); }, [toast]);

  const onDone = (id: string, outcome: CartCallState) => setCarts((cs) => cs.flatMap((c) => {
    if (c.id !== id) return [c];
    const attempts = outcome === "no_answer" ? c.attempts + 1 : c.attempts;
    return cartCallClosed(outcome, attempts) ? [] : [{ ...c, state: outcome, attempts, lastCallAt: new Date().toISOString() }];
  }));

  return (
    <section data-testid="call-carts" aria-labelledby="call-carts-h" className="max-w-[640px] mx-auto px-4 pb-16">
      <div className="mt-14 mb-6 border-t-[6px] border-double border-[#7d8ea3]" aria-hidden />
      <h2 id="call-carts-h" className="text-[22px] font-extrabold tracking-[0.08em] text-[#33465c]">ИЗОСТАВЕНИ КОЛИЧКИ</h2>
      <p className="text-[16px] font-bold text-[#8a1f1f] mt-1">Не са поръчки. Клиентът НЕ е поръчал.</p>
      <p className="text-[13px] text-[#5b6675] mt-1">Клиенти, които са написали телефон и са излезли. Звънни, предложи помощ, отбележи какво стана. Ако поръча, количката изчезва сама.</p>

      {carts.length === 0
        ? <p className="text-center text-[15px] text-[#5b6675] py-8">Няма колички за обаждане.</p>
        : <div className="flex flex-col gap-4 mt-5">{carts.map((c) => <CallCard key={c.id} c={c} now={now} api={api} onDone={onDone} onToast={setToast} />)}</div>}

      {toast && <div role="status" className="fixed left-1/2 -translate-x-1/2 bottom-6 z-50 whitespace-nowrap bg-[#33465c] text-white text-[14px] font-semibold px-5 py-3 rounded-full shadow-lg">{toast}</div>}
    </section>
  );
}

function CallCard({ c, now, api, onDone, onToast }: {
  c: CallCartView; now: number; api: CallCartApi; onDone: (id: string, o: CartCallState) => void; onToast: (t: string) => void;
}) {
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");

  const draft = async () => onToast((await copy(orderDraftText(c))) ? "Данните са копирани – попълни новата поръчка" : "Не успях да копирам");
  const mark = async (o: (typeof OUTCOMES)[number]) => {
    if (o.confirm && !window.confirm(`${c.name || c.phone}\n\n${o.confirm}`)) return;
    setSaving(true); setMsg("");
    try {
      const r = await api.call(c.id, o.key);
      if (!r.ok) { setMsg(r.message); return; }
      onDone(c.id, o.key);
      if (o.key === "will_order") await draft();
      else onToast(`Отбелязано: ${o.label}`);
    } catch { setMsg("Няма връзка. Опитай пак."); } finally { setSaving(false); }
  };

  const callInfo = c.state === "no_answer" ? `Не вдига · ${c.attempts} от ${CART_MAX_NO_ANSWER} опита`
    : c.state === "will_order" ? "Отбелязано „Поръча“ – чака се поръчката" : null;

  return (
    <article data-testid="call-cart" className="rounded-xl border-2 border-dashed border-[#7d8ea3] bg-[#e6ebf2] overflow-hidden">
      <p className="bg-[#33465c] text-white text-center text-[14px] font-extrabold tracking-wide py-2 px-2">🛒 ИЗОСТАВЕНА КОЛИЧКА — НЕ Е ПОРЪЧКА</p>
      <div className="px-4 pt-3 pb-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[17px] font-semibold text-[#1f2a37] truncate">{c.name || "Без име"}</p>
            <p className="text-[15px] text-[#33465c]">{c.phone}</p>
          </div>
          <div className="text-right shrink-0">
            <p className="text-[17px] font-bold text-[#1f2a37]">{money(c.subtotal)}</p>
            <p className="text-[12px] text-[#5b6675]">{agoShort(now, c.leftAt)}</p>
          </div>
        </div>

        <ul className="mt-3 border-y border-[#c5cfdb] divide-y divide-[#c5cfdb]">
          {c.items.map((i, k) => (
            <li key={k} className="py-2 flex justify-between gap-3 text-[14px] text-[#1f2a37]">
              <span>{i.name}{i.qty > 1 ? ` × ${i.qty}` : ""}</span>
              <span className="whitespace-nowrap text-[#5b6675]">{money(i.price * i.qty)}</span>
            </li>
          ))}
        </ul>

        {callInfo && <p className="mt-2 text-[13px] text-[#5b6675]">{callInfo}{c.callBy ? ` · ${c.callBy}` : ""}</p>}

        {/* phone: two big halves; desktop (>=768px): compact buttons sized by their content, 40px high (owner, 02.12.2026) */}
        <div className="mt-3 grid grid-cols-2 gap-2 md:flex md:items-center">
          <a href={`tel:${c.tel}`} className="flex items-center justify-center gap-2 bg-[#33465c] text-white rounded-lg py-3 text-[16px] font-semibold md:h-10 md:py-0 md:px-5 md:min-w-[160px] md:text-[14px]">📞 Звънни</a>
          <button type="button" onClick={draft} className="rounded-lg py-3 text-[15px] font-semibold bg-white text-[#33465c] border border-[#33465c] md:h-10 md:py-0 md:px-5 md:text-[14px]">Направи поръчка</button>
        </div>

        <p className="mt-3 text-[12px] leading-snug text-[#6b7480]">„{callScript(c.items)}“</p>

        <p className="mt-3 text-[12px] font-semibold text-[#5b6675]">Какво стана при обаждането?</p>
        <div className="mt-1.5 grid grid-cols-2 gap-2">
          {OUTCOMES.map((o) => (
            <button key={o.key} type="button" disabled={saving} onClick={() => mark(o)}
              className={`py-3 rounded-lg border text-[14px] font-semibold disabled:opacity-50 ${o.cls}`}>{o.label}</button>
          ))}
        </div>
        {msg && <p role="alert" className="mt-2 text-[13px] text-[#8a1f1f]">{msg}</p>}
      </div>
    </article>
  );
}
