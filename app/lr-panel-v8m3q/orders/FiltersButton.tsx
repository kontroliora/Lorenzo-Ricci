"use client";
// Orders board navigation (owner, 02.12.2026): ONE status bar (single-select, like the panel's main tabs) + ONE "Филтри ▾" button.
// Every choice is applied at once and written to the URL (?status=to_call&pay=card&flags=repeat ...) so a refresh or a shared link
// opens the same view. The active filters are always visible as small chips with × under the status bar.
import { useEffect, useRef, useState } from "react";

// ---- the view (status bar) ----
export type Tab = "new" | "confirmed" | "shipped" | "completed" | "returned" | "complaints" | "cancelled";
export type View = "all" | Tab | "pending" | "fake" | "carts";
export type MoreView = "pending" | "fake" | "carts";

const VIEW_SLUG: Record<View, string> = {
  all: "all", new: "to_call", confirmed: "to_fulfil", shipped: "shipped", completed: "completed", returned: "returned",
  cancelled: "cancelled", complaints: "complaints", pending: "pending", fake: "fake", carts: "carts",
};
const SLUG_VIEW: Record<string, View> = Object.fromEntries(Object.entries(VIEW_SLUG).map(([v, s]) => [s, v as View]));

// ---- the filters ----
export type PayMethod = "all" | "cod" | "card";
export type PayState = "all" | "paid" | "unpaid";
export type MarketPick = "all" | "bg" | "ro";
export type SourcePick = "all" | "lr" | "chronobg";
export type BoardFilters = {
  method: PayMethod; state: PayState;
  partner: boolean; dup: boolean; risk: boolean;
  over24: boolean;          // "Над 24 ч" - set by the first summary card, removable as a chip
  market: MarketPick; source: SourcePick;
};
export const NO_FILTERS: BoardFilters = { method: "all", state: "all", partner: false, dup: false, risk: false, over24: false, market: "all", source: "all" };

const FLAG_SLUG: [keyof BoardFilters, string][] = [["partner", "partner"], ["dup", "repeat"], ["risk", "risk"], ["over24", "over24"]];

/** URL -> view + filters. Unknown values fall back to the defaults. `m` is the old market key (the /romania redirect uses it). */
export function parseBoardQuery(q: Record<string, string | undefined>, defaultView: View): { view: View; filters: BoardFilters } {
  const view = SLUG_VIEW[q.status ?? ""] ?? defaultView;
  const flags = new Set((q.flags ?? "").split(",").filter(Boolean));
  const f: BoardFilters = {
    method: q.pay === "cod" || q.pay === "card" ? q.pay : "all",
    state: q.paid === "paid" || q.paid === "unpaid" ? q.paid : "all",
    partner: flags.has("partner"), dup: flags.has("repeat"), risk: flags.has("risk"), over24: flags.has("over24"),
    market: q.m === "bg" || q.m === "ro" ? q.m : "all",
    source: q.shop === "lr" || q.shop === "chronobg" ? q.shop : "all",
  };
  return { view, filters: f };
}

/** view + filters -> URL (replaceState: no navigation, no server round-trip; the live refresh keeps the new URL). */
export function writeBoardQuery(view: View, f: BoardFilters) {
  const u = new URL(window.location.href);
  const set = (k: string, v: string | null) => (v ? u.searchParams.set(k, v) : u.searchParams.delete(k));
  set("status", VIEW_SLUG[view]);
  set("pay", f.method === "all" ? null : f.method);
  set("paid", f.state === "all" ? null : f.state);
  set("flags", FLAG_SLUG.filter(([k]) => f[k]).map(([, s]) => s).join(",") || null);
  set("m", f.market === "all" ? null : f.market);
  set("shop", f.source === "all" ? null : f.source);
  const next = u.pathname + (u.search ? u.search : "") + u.hash;
  if (next !== window.location.pathname + window.location.search + window.location.hash) window.history.replaceState(window.history.state, "", next);
}

const METHOD_LABEL: Record<PayMethod, string> = { all: "Всички", cod: "Наложен платеж", card: "Карта" };
const STATE_LABEL: Record<PayState, string> = { all: "Всички", paid: "Платени", unpaid: "Неплатени" };
const MARKET_LABEL: Record<MarketPick, string> = { all: "Всички", bg: "България", ro: "🇷🇴 Румъния" };
const SOURCE_LABEL: Record<SourcePick, string> = { all: "Всички магазини", lr: "Lorenzo Ricci", chronobg: "CHRONOBG" };

/** One chip per active filter: its label and how to switch only that one off. */
export function activeChips(f: BoardFilters): { key: string; label: string; clear: Partial<BoardFilters> }[] {
  const out: { key: string; label: string; clear: Partial<BoardFilters> }[] = [];
  if (f.method !== "all") out.push({ key: "method", label: METHOD_LABEL[f.method], clear: { method: "all" } });
  if (f.state !== "all") out.push({ key: "state", label: STATE_LABEL[f.state], clear: { state: "all" } });
  if (f.partner) out.push({ key: "partner", label: "С отметка от партньора", clear: { partner: false } });
  if (f.dup) out.push({ key: "dup", label: "Само повторни", clear: { dup: false } });
  if (f.risk) out.push({ key: "risk", label: "Само некоректни", clear: { risk: false } });
  if (f.over24) out.push({ key: "over24", label: "Над 24 ч", clear: { over24: false } });
  if (f.market !== "all") out.push({ key: "market", label: MARKET_LABEL[f.market], clear: { market: "all" } });
  if (f.source !== "all") out.push({ key: "source", label: SOURCE_LABEL[f.source], clear: { source: "all" } });
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------------
// Status bar
// ---------------------------------------------------------------------------------------------------------------------------
export type StatusItem = { key: View; label: string; count: number | string; tone?: "warn" | "alert"; shown?: number };   // shown: the narrowed number ("12 / 67"), only on the active tab while a filter is on

export function StatusBar({ items, more, value, onChange }: {
  items: StatusItem[];          // the always-visible tabs, in order
  more: StatusItem[];           // what sits under "Още ▾"
  value: View;
  onChange: (v: View) => void;
}) {
  const [open, setOpen] = useState(false);
  const picked = more.find((m) => m.key === value);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);
  // Phone: the active tab is scrolled into the bar's view (horizontally only - the page itself never moves).
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scroller.current, tab = el?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!el || !tab) return;
    const l = tab.offsetLeft, r = l + tab.offsetWidth;   // the scroller is `relative`: offsetLeft is inside it
    if (l < el.scrollLeft) el.scrollLeft = l - 8;
    else if (r > el.scrollLeft + el.clientWidth) el.scrollLeft = r - el.clientWidth + 8;
  }, [value]);

  return (
    <div role="tablist" aria-label="Статус" data-testid="status-bar" className="relative flex items-stretch mt-3 shadow-[inset_0_-1px_0_rgba(255,255,255,0.1)]">
      <div ref={scroller} className="relative flex-1 min-w-0 flex items-stretch overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {items.map((t) => <TabButton key={t.key} item={t} active={value === t.key} onClick={() => onChange(t.key)} />)}
      </div>
      {more.length > 0 && (
        <div className="relative flex-shrink-0 flex items-stretch">
          <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu" data-testid="status-more"
            className={`flex items-center gap-1 whitespace-nowrap px-1.5 py-2.5 text-[12.5px] border-b-2 transition-colors ${
              picked ? "text-white border-white font-medium" : "text-white/45 border-transparent hover:text-white/80"}`}>
            {picked ? picked.label : "Още"}
            {picked && <Counter item={picked} active />}
            <span aria-hidden className="text-[10px] opacity-70">▾</span>
          </button>
          {open && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} aria-hidden />
              <div role="menu" className="absolute right-0 top-full mt-1 z-50 min-w-[250px] rounded-xl py-1.5"
                style={{ background: "#11162b", border: "0.5px solid rgba(255,255,255,0.18)", boxShadow: "0 12px 40px rgba(0,0,0,0.5)" }}>
                {more.map((m) => (
                  <button key={m.key} type="button" role="menuitem" onClick={() => { onChange(m.key); setOpen(false); }}
                    className={`w-full flex items-center gap-3 px-4 py-2.5 text-left text-[13px] hover:bg-white/[0.05] ${value === m.key ? "text-white font-medium" : "text-white/75"}`}>
                    <span className="flex-1 whitespace-nowrap">{m.label}</span>
                    <span className="text-white/45 text-xs">{m.count}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function TabButton({ item, active, onClick }: { item: StatusItem; active: boolean; onClick: () => void }) {
  return (
    <button type="button" role="tab" aria-selected={active} onClick={onClick} data-testid={`status-${item.key}`}
      className={`flex items-center gap-1 whitespace-nowrap px-1.5 py-2.5 text-[12.5px] border-b-2 transition-colors ${
        active ? "text-white border-white font-medium" : "text-white/45 border-transparent hover:text-white/80"}`}>
      {item.label}
      <Counter item={item} active={active} />
    </button>
  );
}

function Counter({ item, active }: { item: StatusItem; active: boolean }) {
  const tone = item.tone === "warn" ? { fg: "#FAC775", bg: active ? "rgba(250,199,117,0.28)" : "rgba(250,199,117,0.16)" }
    : item.tone === "alert" ? { fg: "#F09595", bg: active ? "rgba(240,149,149,0.3)" : "rgba(240,149,149,0.18)" }
    : { fg: active ? "#fff" : "rgba(255,255,255,0.55)", bg: active ? "rgba(255,255,255,0.2)" : "rgba(255,255,255,0.07)" };
  return (
    <span data-testid={item.shown !== undefined ? "narrowed-count" : undefined}
      style={{ color: tone.fg, background: tone.bg, borderRadius: 20, padding: "0 6px", fontSize: 11, fontWeight: 500, lineHeight: "18px", whiteSpace: "nowrap" }}>
      {item.shown !== undefined ? <><b style={{ fontWeight: 700 }}>{item.shown}</b> / {item.count}</> : item.count}
    </span>
  );
}

// ---------------------------------------------------------------------------------------------------------------------------
// "Филтри ▾" - dropdown on the desktop, bottom sheet on the phone. Applies at once.
// ---------------------------------------------------------------------------------------------------------------------------
export function FiltersButton({ value, onChange, counts, showRomania, showSource }: {
  value: BoardFilters;
  onChange: (f: BoardFilters) => void;
  counts: { partner: number; dup: number; risk: number; all: number; bg: number; ro: number };
  showRomania: boolean;   // hidden when there are no Romanian orders (unless it is the current choice)
  showSource: boolean;    // "Магазин" only when there are CHRONOBG orders
}) {
  const [open, setOpen] = useState(false);
  const n = activeChips(value).length;
  const set = (p: Partial<BoardFilters>) => onChange({ ...value, ...p });
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const radio = <T extends string>(name: string, cur: T, opts: [T, string, number?][], pick: (v: T) => void) => opts.map(([k, label, c]) => (
    <label key={k} style={row}>
      <input type="radio" name={name} checked={cur === k} onChange={() => pick(k)} style={input} />
      <span style={{ flex: 1 }}>{label}</span>
      {c !== undefined && <span style={countStyle}>{c}</span>}
    </label>
  ));
  const check = (k: "partner" | "dup" | "risk", label: string, c: number) => (
    <label key={k} style={row}>
      <input type="checkbox" checked={value[k]} onChange={(e) => set({ [k]: e.target.checked })} style={input} />
      <span style={{ flex: 1 }}>{label}</span>
      <span style={countStyle}>{c}</span>
    </label>
  );
  const markets: [MarketPick, string, number][] = [["all", "Всички", counts.all], ["bg", "България", counts.bg]];
  if (showRomania || value.market === "ro") markets.push(["ro", "🇷🇴 Румъния", counts.ro]);

  return (
    <div ref={box} style={{ position: "relative", flexShrink: 0 }}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} data-testid="filters-button"
        style={{
          height: "100%", minHeight: 42, whiteSpace: "nowrap", borderRadius: 10, padding: "0 14px", fontSize: 13, cursor: "pointer",
          display: "inline-flex", alignItems: "center", gap: 7,
          // with a filter on: the gold of the "За обаждане" counter - border, ~12% background, gold text, solid badge
          background: n ? "rgba(250,199,117,0.12)" : "rgba(255,255,255,0.05)",
          border: `${n ? "1px" : "0.5px"} solid ${n ? "#FAC775" : "rgba(255,255,255,0.15)"}`,
          color: n ? "#FAC775" : "rgba(255,255,255,0.75)", fontWeight: n ? 600 : 400,
        }}>
        Филтри
        {n > 0 && <span data-testid="filters-badge" style={{ background: "#FAC775", color: "#0a0e1f", borderRadius: 20, minWidth: 20, height: 20, display: "inline-flex", alignItems: "center", justifyContent: "center", padding: "0 6px", fontSize: 12, fontWeight: 800 }}>{n}</span>}
        <span aria-hidden style={{ fontSize: 10, opacity: 0.8 }}>▾</span>
      </button>

      {open && (
        <>
          {/* outside tap = close; dimmed on the phone (bottom sheet), invisible on the desktop (dropdown) */}
          <div onClick={() => setOpen(false)} className="fixed inset-0 z-40 bg-black/55 sm:bg-transparent" aria-hidden />
          <div role="dialog" aria-label="Филтри" data-testid="filters-panel"
            className="fixed inset-x-0 bottom-0 z-50 rounded-t-2xl sm:absolute sm:inset-x-auto sm:bottom-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[340px] sm:rounded-xl"
            style={{ background: "#11162b", border: "0.5px solid rgba(255,255,255,0.18)", boxShadow: "0 12px 40px rgba(0,0,0,0.5)", padding: "16px 16px 0", maxHeight: "85vh", overflowY: "auto" }}>
            <div style={{ display: "flex", alignItems: "center", marginBottom: 2 }}>
              <b style={{ fontSize: 15, color: "#fff", flex: 1 }}>Филтри</b>
              <button type="button" onClick={() => setOpen(false)} aria-label="Затвори" style={{ background: "none", border: "none", color: "rgba(255,255,255,0.55)", fontSize: 22, cursor: "pointer", lineHeight: 1 }}>×</button>
            </div>

            <p style={head}>Плащане</p>
            {radio<PayMethod>("pay-method", value.method, [["all", "Всички"], ["cod", "Наложен платеж"], ["card", "Карта"]], (v) => set({ method: v }))}
            <div style={{ height: 1, background: "rgba(255,255,255,0.08)", margin: "4px 0" }} />
            {radio<PayState>("pay-state", value.state, [["all", "Платени и неплатени"], ["paid", "Платени"], ["unpaid", "Неплатени"]], (v) => set({ state: v }))}

            <p style={head}>Отметки</p>
            {check("partner", "С отметка от партньора", counts.partner)}
            {check("dup", "Само повторни", counts.dup)}
            {check("risk", "Само некоректни", counts.risk)}
            {value.over24 && (
              <label style={row}>
                <input type="checkbox" checked onChange={() => set({ over24: false })} style={input} />
                <span style={{ flex: 1 }}>Над 24 ч</span>
              </label>
            )}

            <p style={head}>Държава</p>
            {radio<MarketPick>("market", value.market, markets, (v) => set({ market: v }))}

            {showSource && (<>
              <p style={head}>Магазин</p>
              {radio<SourcePick>("source", value.source, [["all", "Всички магазини"], ["lr", "Lorenzo Ricci"], ["chronobg", "CHRONOBG"]], (v) => set({ source: v }))}
            </>)}

            {/* stays in view at the bottom of a tall sheet on the phone */}
            <div style={{ display: "flex", gap: 10, marginTop: 12, position: "sticky", bottom: 0, background: "#11162b", padding: "10px 0 calc(16px + env(safe-area-inset-bottom))" }}>
              <button type="button" onClick={() => onChange(NO_FILTERS)} disabled={!n} data-testid="filters-clear"
                style={{ flex: 1, minHeight: 44, borderRadius: 10, border: "0.5px solid rgba(255,255,255,0.25)", background: "transparent", color: n ? "rgba(255,255,255,0.85)" : "rgba(255,255,255,0.3)", fontSize: 14, cursor: n ? "pointer" : "default" }}>
                Изчисти
              </button>
              <button type="button" onClick={() => setOpen(false)} className="sm:hidden"
                style={{ flex: 1, minHeight: 44, borderRadius: 10, border: "none", background: "#fff", color: "#0a0e1f", fontSize: 14, fontWeight: 700, cursor: "pointer" }}>
                Готово
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

const head: React.CSSProperties = { margin: "12px 0 2px", fontSize: 11, letterSpacing: "0.12em", textTransform: "uppercase", color: "rgba(255,255,255,0.45)" };
const row: React.CSSProperties = { display: "flex", alignItems: "center", gap: 10, padding: "7px 2px", fontSize: 14, color: "#fff", cursor: "pointer" };
const input: React.CSSProperties = { width: 17, height: 17, accentColor: "#fff" };
const countStyle: React.CSSProperties = { color: "rgba(255,255,255,0.45)", fontSize: 12 };

// ---------------------------------------------------------------------------------------------------------------------------
// "ФИЛТРИРАНО" banner (owner, 02.12.2026): a solid gold strip under the status bar whenever at least one filter is on, so a
// narrowed list can never be mistaken for the whole one. No filter -> nothing rendered, zero height.
// Phone: the chips scroll sideways inside the strip, "Изчисти всички" stays fixed at its right end.
// ---------------------------------------------------------------------------------------------------------------------------
const GOLD = "#FAC775";

export function FunnelIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden style={{ flexShrink: 0 }}>
      <path d="M3 5h18l-7 8.5V19l-4 2v-7.5L3 5z" stroke={GOLD} strokeWidth="2" strokeLinejoin="round" fill="rgba(250,199,117,0.25)" />
    </svg>
  );
}

export function ActiveChips({ filters, onChange, shown, total, note }: {
  filters: BoardFilters; onChange: (f: BoardFilters) => void; shown: number; total: number; note?: string;
}) {
  const chips = activeChips(filters);
  if (chips.length === 0) return null;
  const label = (
    <span className="inline-flex items-center gap-1.5 flex-shrink-0" style={{ color: GOLD, fontSize: 12, fontWeight: 800, letterSpacing: "0.1em", textTransform: "uppercase" }}>
      <FunnelIcon />Филтрирано
    </span>
  );
  const seen = <span className="whitespace-nowrap flex-shrink-0" style={{ color: "rgba(255,255,255,0.75)", fontSize: 12 }}>виждаш <b style={{ color: "#fff" }}>{shown}</b> от <b style={{ color: "#fff" }}>{total}</b></span>;
  return (
    <>
    <div data-testid="active-chips" role="status" aria-label="Активни филтри" className="mt-3 rounded-lg px-3 py-2.5 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3"
      style={{ background: "rgba(250,199,117,0.10)", borderLeft: `3px solid ${GOLD}` }}>
      <div className="flex items-center gap-2">
        {label}
        <span className="ml-auto sm:hidden">{seen}</span>
      </div>
      <div className="flex items-center gap-2 flex-1 min-w-0">
        <div className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {chips.map((c) => (
            <button key={c.key} type="button" onClick={() => onChange({ ...filters, ...c.clear })} aria-label={`Махни филтъра ${c.label}`}
              className="inline-flex flex-shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] text-white hover:bg-[rgba(250,199,117,0.18)]"
              style={{ background: "rgba(250,199,117,0.08)", border: `1px solid ${GOLD}` }}>
              {c.label}<span aria-hidden style={{ color: GOLD, fontSize: 14, lineHeight: 1 }}>×</span>
            </button>
          ))}
        </div>
        <span className="hidden sm:inline">{seen}</span>
        <button type="button" onClick={() => onChange(NO_FILTERS)} data-testid="clear-all"
          className="flex-shrink-0 whitespace-nowrap rounded-md px-3 py-1.5 text-[12px] font-bold"
          style={{ background: GOLD, color: "#0a0e1f" }}>
          Изчисти всички
        </button>
      </div>
    </div>
    {note && <p className="mt-1.5 text-white/40 text-[11px]">{note}</p>}
    </>
  );
}

/** 0 orders because of the filters: never looks like "there are no orders". */
export function FilteredEmpty({ unfiltered, where, onClear }: { unfiltered: number; where: string; onClear: () => void }) {
  return (
    <div data-testid="filtered-empty" className="text-center py-12 px-4 rounded-xl" style={{ border: "1px dashed rgba(250,199,117,0.45)", background: "rgba(250,199,117,0.04)" }}>
      <div className="flex justify-center mb-3"><FunnelIcon size={28} /></div>
      <p style={{ color: "#fff", fontSize: 16, fontWeight: 600, margin: 0 }}>Няма поръчки с тези филтри</p>
      <p style={{ color: "rgba(255,255,255,0.55)", fontSize: 13, margin: "6px 0 18px" }}>
        {unfiltered > 0 ? <>Без филтрите {where} има <b style={{ color: "#fff" }}>{unfiltered}</b>.</> : <>И без филтрите {where} няма поръчки.</>}
      </p>
      <button type="button" onClick={onClear} data-testid="filtered-empty-clear"
        style={{ minHeight: 48, padding: "0 28px", borderRadius: 12, border: "none", background: GOLD, color: "#0a0e1f", fontSize: 15, fontWeight: 800, cursor: "pointer" }}>
        Изчисти филтрите
      </button>
    </div>
  );
}
