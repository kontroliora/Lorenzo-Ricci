"use client";
// "Филтри ▾" (owner, 01.12.2026): every filter of the orders board sits behind ONE button so nothing is switched on by a stray tap.
// The panel edits a DRAFT; only "Приложи" hands it to the board. Closing it any other way (×, outside tap, Esc) drops the draft.
// Nothing is remembered: no localStorage / sessionStorage / URL - a reload starts with no filter.
import { useEffect, useRef, useState } from "react";
import type { PayMethodFilter, PayStateFilter } from "@/lib/order-status";

export type PayPick = "all" | "cod" | "card" | "paid" | "unpaid";
export type BoardFilters = { pay: PayPick; partner: boolean; dup: boolean; risk: boolean; fake: boolean; carts: boolean; pending: boolean };
export const NO_FILTERS: BoardFilters = { pay: "all", partner: false, dup: false, risk: false, fake: false, carts: false, pending: false };

const PAY: [PayPick, string][] = [["all", "Всички"], ["cod", "Наложен"], ["card", "Карта"], ["paid", "Платени"], ["unpaid", "Неплатени"]];
const MARKS: [keyof BoardFilters, string][] = [["partner", "От партньора"], ["dup", "Повторни"], ["risk", "Некоректни"]];
const OTHER: [keyof BoardFilters, string][] = [["fake", "Фалшиви"], ["carts", "Изоставени колички"], ["pending", "Чакат плащане"]];

export const payMethodOf = (p: PayPick): PayMethodFilter => (p === "cod" || p === "card" ? p : "all");
export const payStateOf = (p: PayPick): PayStateFilter => (p === "paid" || p === "unpaid" ? p : "all");

/** The names of the active filters, in the order of the panel (for the button count and the yellow bar). */
export function activeNames(f: BoardFilters): string[] {
  const out: string[] = [];
  if (f.pay !== "all") out.push(PAY.find(([k]) => k === f.pay)![1]);
  for (const [k, label] of [...MARKS, ...OTHER]) if (f[k]) out.push(label);
  return out;
}

export function FiltersButton({ value, onApply, counts, showCarts }: {
  value: BoardFilters;
  onApply: (f: BoardFilters) => void;
  counts: Partial<Record<keyof BoardFilters, string | number>>;
  showCarts: boolean;   // abandoned carts are Bulgarian: not offered under the Romania market
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<BoardFilters>(value);
  const n = activeNames(value).length;
  const close = () => setOpen(false);   // the draft is thrown away: it is re-seeded from `value` on the next open
  const openPanel = () => { setDraft(value); setOpen(true); };
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const check = (k: keyof BoardFilters, label: string) => (
    <label key={k} style={row}>
      <input type="checkbox" checked={!!draft[k]} onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.checked }))} style={{ width: 18, height: 18, accentColor: "#FAC775" }} />
      <span style={{ flex: 1 }}>{label}</span>
      {counts[k] !== undefined && <span style={{ color: "rgba(255,255,255,0.45)", fontSize: 12 }}>{counts[k]}</span>}
    </label>
  );

  return (
    <div ref={box} style={{ position: "relative", flexShrink: 0 }}>
      <button type="button" onClick={() => (open ? close() : openPanel())} aria-expanded={open} data-testid="filters-button"
        style={{
          height: "100%", minHeight: 42, whiteSpace: "nowrap", borderRadius: 10, padding: "0 14px", fontSize: 13, cursor: "pointer",
          fontWeight: n ? 600 : 400,
          background: n ? "rgba(250,199,117,0.16)" : "rgba(255,255,255,0.05)",
          border: `${n ? "1px" : "0.5px"} solid ${n ? "#FAC775" : "rgba(255,255,255,0.15)"}`,
          color: n ? "#FAC775" : "rgba(255,255,255,0.75)",
        }}>
        {n ? `Филтри (${n})` : "Филтри"} ▾
      </button>

      {open && (
        <>
          {/* outside tap = close without applying; dimmed on the phone (bottom sheet), invisible on the desktop (dropdown) */}
          <div onClick={close} className="fixed inset-0 z-40 bg-black/55 sm:bg-transparent" aria-hidden />
          <div role="dialog" aria-label="Филтри" data-testid="filters-panel"
            className="fixed inset-x-0 bottom-0 z-50 rounded-t-2xl sm:absolute sm:inset-x-auto sm:bottom-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[340px] sm:rounded-xl"
            style={{ background: "#11162b", border: "0.5px solid rgba(255,255,255,0.18)", boxShadow: "0 12px 40px rgba(0,0,0,0.5)", padding: "16px 16px calc(16px + env(safe-area-inset-bottom))", maxHeight: "85vh", overflowY: "auto" }}>
            <div style={{ display: "flex", alignItems: "center", marginBottom: 6 }}>
              <b style={{ fontSize: 15, color: "#fff", flex: 1 }}>Филтри</b>
              <button type="button" onClick={close} aria-label="Затвори без промяна" style={{ background: "none", border: "none", color: "rgba(255,255,255,0.55)", fontSize: 22, cursor: "pointer", lineHeight: 1 }}>×</button>
            </div>

            <p style={head}>Плащане</p>
            {PAY.map(([k, label]) => (
              <label key={k} style={row}>
                <input type="radio" name="pay" checked={draft.pay === k} onChange={() => setDraft((d) => ({ ...d, pay: k }))} style={{ width: 18, height: 18, accentColor: "#FAC775" }} />
                <span>{label}</span>
              </label>
            ))}

            <p style={head}>Отметки</p>
            {MARKS.map(([k, label]) => check(k, label))}

            <p style={head}>Други</p>
            {OTHER.filter(([k]) => k !== "carts" || showCarts).map(([k, label]) => check(k, label))}

            {/* stays in view at the bottom of a tall sheet on the phone */}
            <div style={{ display: "flex", gap: 10, marginTop: 12, position: "sticky", bottom: "calc(-16px - env(safe-area-inset-bottom))", background: "#11162b", padding: "10px 0 calc(16px + env(safe-area-inset-bottom))", marginBottom: "calc(-16px - env(safe-area-inset-bottom))" }}>
              <button type="button" onClick={() => setDraft(NO_FILTERS)} data-testid="filters-clear"
                style={{ flex: 1, minHeight: 44, borderRadius: 10, border: "0.5px solid rgba(255,255,255,0.25)", background: "transparent", color: "rgba(255,255,255,0.8)", fontSize: 14, cursor: "pointer" }}>
                Изчисти
              </button>
              <button type="button" onClick={() => { onApply(draft); close(); }} data-testid="filters-apply"
                style={{ flex: 1, minHeight: 44, borderRadius: 10, border: "none", background: "#FAC775", color: "#0a0e1f", fontSize: 14, fontWeight: 700, cursor: "pointer" }}>
                Приложи
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

const head: React.CSSProperties = { margin: "12px 0 4px", fontSize: 11, letterSpacing: "0.12em", textTransform: "uppercase", color: "rgba(255,255,255,0.45)" };
const row: React.CSSProperties = { display: "flex", alignItems: "center", gap: 10, padding: "8px 2px", fontSize: 14, color: "#fff", cursor: "pointer" };

/** The yellow strip above the list whenever a filter or a search narrows what is shown. */
export function FilterBar({ names, shown, total, onReset }: { names: string[]; shown: number; total: number; onReset: () => void }) {
  return (
    <div data-testid="filter-bar" style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", background: "rgba(250,199,117,0.14)", border: "1px solid #FAC775", borderRadius: 10, padding: "10px 14px" }}>
      <span style={{ flex: 1, minWidth: 200, color: "#FAC775", fontSize: 13 }}>
        Филтрирано: <b>{names.join(", ")}</b> – виждаш {shown} от {total}
      </span>
      <button type="button" onClick={onReset} data-testid="filter-reset"
        style={{ borderRadius: 8, border: "none", background: "#FAC775", color: "#0a0e1f", fontSize: 13, fontWeight: 700, padding: "7px 14px", cursor: "pointer" }}>
        Покажи всички
      </button>
    </div>
  );
}
