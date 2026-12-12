"use client";
import Image from "next/image";
import { useRef, useState } from "react";
import type { ProductCategory } from "@/lib/types";

export type InventoryRow = {
  slug: string;
  name: string;
  sku: string;
  category: ProductCategory;
  coverSrc: string;
  coverAlt: string;
  stock: number;      // free-to-sell count (wallet_inventory.stock) = Налично за продажба
  reserved: number;   // units of open orders still on the shelf (new / confirmed / card pending, parcels not shipped) = Запазено
  available: number;  // = stock (unified decrement model)
  counted: number | null;     // the last shelf count (owner 12.12.2026) = Преброено
  countedAt: string | null;
  countedBy: string | null;
  draft: { id: number; counted: number; by: string; at: string } | null;   // Деивид's counting sheet, not applied yet
  tracked: boolean;   // false → no wallet_inventory row → checkout sells it with no cap
  forSale: boolean;   // lib/products.ts inStock — false = owner's off switch
  price: number;
  originalPrice?: number;
  unit_cost?: number | null;  // cost of goods in EUR (finance_settings default if null)
};

const CATEGORY_LABELS: Record<ProductCategory, string> = {
  watches: "Часовници",
  jewellery: "Бижута",
  wallets: "Портфейли",
  cardholders: "Кардхолдъри",
  bags: "Чанти",
};

const CATEGORY_ORDER: ProductCategory[] = ["watches", "jewellery", "wallets", "cardholders", "bags"];

const VALID_DISCOUNTS = new Set([10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70]);

const DISCOUNT_TIMEOUT_MS = 10000;

type DiscountBody =
  | { slug: string; action: "apply"; type: "percent"; pct: number }
  | { slug: string; action: "apply"; type: "fixed"; newPrice: number }
  | { slug: string; action: "remove" };

async function postDiscount(body: DiscountBody) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DISCOUNT_TIMEOUT_MS);
  try {
    const res = await fetch("/api/admin/products/discount", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const data = await res.json();
    if (!res.ok) return { ok: false as const, error: data.error ?? "Грешка при запис" };
    return data as { ok: true; newPrice?: number; originalPrice?: number; restoredPrice?: number };
  } finally {
    clearTimeout(timer);
  }
}

function StockDot({ qty }: { qty: number }) {
  const color =
    qty === 0 ? "bg-red-500" : qty <= 5 ? "bg-amber-400" : "bg-emerald-400";
  return <span className={`inline-block w-2 h-2 rounded-full flex-shrink-0 ${color}`} />;
}

const shortWhen = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("bg-BG", { timeZone: "Europe/Sofia", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
};

export function InventoryTable({ rows, costEnabled = false, canCount = false }: { rows: InventoryRow[]; costEnabled?: boolean; canCount?: boolean }) {
  // Owner 12.12.2026: the field takes what is COUNTED on the shelf (empty until typed); the database answers with the free-to-sell number.
  const [stocks, setStocks] = useState<Record<string, number>>(
    Object.fromEntries(rows.map((r) => [r.slug, r.stock]))
  );
  const [countIn, setCountIn] = useState<Record<string, string>>({});
  const [counts, setCounts] = useState<Record<string, { counted: number | null; at: string | null; by: string | null }>>(
    Object.fromEntries(rows.map((r) => [r.slug, { counted: r.counted, at: r.countedAt, by: r.countedBy }]))
  );
  const [reservedNow, setReservedNow] = useState<Record<string, number>>(Object.fromEntries(rows.map((r) => [r.slug, r.reserved])));
  const [drafts, setDrafts] = useState<Record<string, InventoryRow["draft"]>>(Object.fromEntries(rows.map((r) => [r.slug, r.draft])));
  const [countMsg, setCountMsg] = useState<Record<string, string>>({});
  const [unitCosts, setUnitCosts] = useState<Record<string, string>>(
    Object.fromEntries(rows.map((r) => [r.slug, r.unit_cost != null ? String(r.unit_cost) : ""]))
  );
  const [saving, setSaving]   = useState<Record<string, boolean>>({});
  const [saved,  setSaved]    = useState<Record<string, boolean>>({});
  const [errors, setErrors]   = useState<Record<string, string>>({});
  const [tracked, setTracked] = useState<Record<string, boolean>>(
    Object.fromEntries(rows.map((r) => [r.slug, r.tracked]))
  );

  // Discount state — one shared `busy` flag per slug so Приложи/↺ lock each other
  // out (they mutate the same product's price and can't safely overlap), and a
  // request sequence number so a slow/stale response can never clobber a newer one.
  const [discountPct, setDiscountPct] = useState<Record<string, string>>({});
  const [fixedPrice, setFixedPrice]   = useState<Record<string, string>>({});
  const [discountMode, setDiscountMode] = useState<Record<string, "percent" | "fixed">>({});
  const [busy, setBusy]               = useState<Record<string, boolean>>({});
  const [discountMsg, setDiscountMsg] = useState<Record<string, string>>({});
  const [prices, setPrices] = useState<Record<string, { price: number; originalPrice?: number }>>(
    Object.fromEntries(rows.map((r) => [r.slug, { price: r.price, originalPrice: r.originalPrice }]))
  );
  const reqSeq = useRef<Record<string, number>>({});

  // The shelf count -> the database sets free-to-sell = counted − Запазено (atomic) and writes the history row.
  const handleCount = async (slug: string, fromDraft?: { id: number; counted: number }) => {
    const raw = fromDraft ? String(fromDraft.counted) : (countIn[slug] ?? "").trim();
    const counted = Number(raw);
    if (raw === "" || !Number.isInteger(counted) || counted < 0) { setErrors((e) => ({ ...e, [slug]: "Въведи преброеното (0 или повече)" })); return; }
    setSaving((s) => ({ ...s, [slug]: true }));
    setErrors((e) => ({ ...e, [slug]: "" }));
    try {
      const res = await fetch("/api/admin/inventory", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug, counted, ...(fromDraft ? { draftId: fromDraft.id } : {}) }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; reserved?: number; after?: number; short?: number };
      if (!res.ok || !data.ok) throw new Error(data.error ?? "Грешка при запис");
      setStocks((s) => ({ ...s, [slug]: Number(data.after ?? 0) }));
      setReservedNow((r) => ({ ...r, [slug]: Number(data.reserved ?? 0) }));
      setCounts((c) => ({ ...c, [slug]: { counted, at: new Date().toISOString(), by: "Давид" } }));
      setCountIn((c) => ({ ...c, [slug]: "" }));
      if (fromDraft) setDrafts((d) => ({ ...d, [slug]: null }));
      setTracked((t) => ({ ...t, [slug]: true }));
      setCountMsg((m) => ({ ...m, [slug]: data.short
        ? `⚠ Преброени ${counted}, а чакащите поръчки искат ${data.reserved}: не стигат ${data.short} бр. Налично за продажба: 0.`
        : `✓ Преброени ${counted} − запазени ${data.reserved} = налично ${data.after}` }));
      setSaved((s) => ({ ...s, [slug]: true }));
      setTimeout(() => setSaved((s) => ({ ...s, [slug]: false })), 2500);
    } catch (e) {
      setErrors((er) => ({ ...er, [slug]: e instanceof Error ? e.message : "Грешка при запис" }));
    }
    setSaving((s) => ({ ...s, [slug]: false }));
  };

  // the cost price alone (the stock is not touched)
  const handleCost = async (slug: string) => {
    const rawCost = unitCosts[slug] ?? "";
    const unit_cost = rawCost === "" ? null : (parseFloat(rawCost) || null);
    const res = await fetch("/api/admin/inventory", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug, unit_cost }) }).catch(() => null);
    setCountMsg((m) => ({ ...m, [slug]: res?.ok ? "✓ Себестойността е записана" : "Себестойността не се записа" }));
  };

  const handleReset = async (slug: string) => {
    const before = prices[slug];
    if (!before?.originalPrice || busy[slug]) return;
    const restoredPrice = before.originalPrice;
    const seq = (reqSeq.current[slug] ?? 0) + 1;
    reqSeq.current[slug] = seq;

    // Show the restored price immediately — don't make the owner wait on the network.
    setPrices((p) => ({ ...p, [slug]: { price: restoredPrice, originalPrice: undefined } }));
    setDiscountMsg((m) => ({ ...m, [slug]: "" }));
    setBusy((b) => ({ ...b, [slug]: true }));

    try {
      const result = await postDiscount({ slug, action: "remove" });
      if (reqSeq.current[slug] !== seq) return; // a newer request already superseded this one
      if (result.ok && result.restoredPrice != null) {
        setPrices((p) => ({ ...p, [slug]: { price: result.restoredPrice!, originalPrice: undefined } }));
        setDiscountMsg((m) => ({ ...m, [slug]: `✓ Restored €${result.restoredPrice}` }));
      } else {
        // Unconfirmed (error or timeout/abort) — never claim success. Revert.
        setPrices((p) => ({ ...p, [slug]: before }));
        setDiscountMsg((m) => ({ ...m, [slug]: "error" in result ? result.error : "Не се записа — опитайте пак" }));
      }
    } catch {
      if (reqSeq.current[slug] !== seq) return;
      setPrices((p) => ({ ...p, [slug]: before }));
      setDiscountMsg((m) => ({ ...m, [slug]: "Не се записа — опитайте пак" }));
    } finally {
      if (reqSeq.current[slug] === seq) setBusy((b) => ({ ...b, [slug]: false }));
    }
  };

  const handleDiscount = async (slug: string) => {
    const before = prices[slug];
    if (!before || busy[slug]) return;
    const mode = discountMode[slug] ?? "percent";

    let body: DiscountBody;
    let optimisticPrice: number;

    if (mode === "fixed") {
      const requested = parseFloat(fixedPrice[slug] ?? "");
      if (!Number.isFinite(requested) || requested <= 0 || requested >= before.price) {
        setDiscountMsg((m) => ({ ...m, [slug]: `Трябва да е под €${before.price}` }));
        return;
      }
      optimisticPrice = parseFloat(requested.toFixed(2));
      body = { slug, action: "apply", type: "fixed", newPrice: optimisticPrice };
    } else {
      const pct = parseInt(discountPct[slug] ?? "");
      if (!VALID_DISCOUNTS.has(pct)) {
        setDiscountMsg((m) => ({ ...m, [slug]: "10–70, стъпка 5" }));
        return;
      }
      optimisticPrice = parseFloat((before.price * (1 - pct / 100)).toFixed(2));
      body = { slug, action: "apply", type: "percent", pct };
    }

    const seq = (reqSeq.current[slug] ?? 0) + 1;
    reqSeq.current[slug] = seq;

    // Optimistic update: show the discounted price the instant the button is pressed.
    setPrices((p) => ({ ...p, [slug]: { price: optimisticPrice, originalPrice: before.price } }));
    setDiscountPct((d) => ({ ...d, [slug]: "" }));
    setFixedPrice((f) => ({ ...f, [slug]: "" }));
    setBusy((b) => ({ ...b, [slug]: true }));
    setDiscountMsg((m) => ({ ...m, [slug]: "" }));

    try {
      const result = await postDiscount(body);
      if (reqSeq.current[slug] !== seq) return; // a newer request already superseded this one
      if (result.ok && result.newPrice != null && result.originalPrice != null) {
        setPrices((p) => ({ ...p, [slug]: { price: result.newPrice!, originalPrice: result.originalPrice } }));
        setDiscountMsg((m) => ({
          ...m,
          [slug]: `✓ €${result.originalPrice} → €${result.newPrice}`,
        }));
      } else {
        // Unconfirmed (error or timeout/abort) — never claim success. Revert.
        setPrices((p) => ({ ...p, [slug]: before }));
        setDiscountMsg((m) => ({ ...m, [slug]: "error" in result ? result.error : "Не се записа — опитайте пак" }));
      }
    } catch {
      if (reqSeq.current[slug] !== seq) return;
      setPrices((p) => ({ ...p, [slug]: before }));
      setDiscountMsg((m) => ({ ...m, [slug]: "Не се записа — опитайте пак" }));
    } finally {
      if (reqSeq.current[slug] === seq) setBusy((b) => ({ ...b, [slug]: false }));
    }
  };

  const groupedRows = CATEGORY_ORDER.map((cat) => ({
    cat,
    label: CATEGORY_LABELS[cat],
    items: rows.filter((r) => r.category === cat),
  })).filter((g) => g.items.length > 0);

  return (
    <div className="flex flex-col gap-10">
      {groupedRows.map(({ cat, label, items }) => (
        <div key={cat}>
          {/* Category header */}
          <div className="flex items-center gap-4 mb-3">
            <p className="font-sans text-[10px] tracking-[0.28em] uppercase text-white/35 flex-shrink-0">
              {label}
            </p>
            <div className="flex-1 h-px bg-white/8" />
            <p className="font-sans text-[10px] text-white/20 flex-shrink-0">
              {items.length} продукта
            </p>
          </div>

          {/* Rows */}
          <div className="flex flex-col gap-1">
            {items.map((row) => {
              const qty = stocks[row.slug] ?? 0;
              const available = qty;
              const rowPrice = prices[row.slug];
              const mode = discountMode[row.slug] ?? "percent";
              const pct = parseInt(discountPct[row.slug] ?? "");
              const VALID = [10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70];
              const fixedVal = parseFloat(fixedPrice[row.slug] ?? "");
              const previewPrice =
                mode === "percent"
                  ? VALID.includes(pct) && rowPrice?.price
                    ? (rowPrice.price * (1 - pct / 100)).toFixed(2)
                    : null
                  : Number.isFinite(fixedVal) && fixedVal > 0 && rowPrice?.price && fixedVal < rowPrice.price
                    ? fixedVal.toFixed(2)
                    : null;
              return (
                <div
                  key={row.slug}
                  className="flex items-center gap-3 sm:gap-4 px-3 sm:px-4 py-3 bg-white/3 border border-white/6 hover:bg-white/5 transition-colors"
                >
                  {/* Thumbnail */}
                  <div className="relative w-10 h-10 flex-shrink-0 bg-white overflow-hidden">
                    <Image
                      src={row.coverSrc}
                      alt={row.coverAlt}
                      fill
                      sizes="40px"
                      className="object-contain p-0.5"
                    />
                  </div>

                  {/* Name + SKU + price */}
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-white truncate" style={{ fontFamily: "Georgia, serif" }}>
                      {row.name}
                    </p>
                    <p className="font-mono text-[10px] text-white/30 mt-0.5">{row.sku}</p>
                    <p className="font-sans text-[10px] text-white/40 mt-0.5">
                      €{rowPrice?.price}
                      {rowPrice?.originalPrice ? (
                        <span className="line-through text-white/20 ml-1">€{rowPrice.originalPrice}</span>
                      ) : null}
                    </p>
                    {!tracked[row.slug] && (
                      <p className="font-sans text-[10px] text-red-400 mt-0.5">
                        Без запис в базата — продава се без ограничение. Запазете число.
                      </p>
                    )}
                    {!row.forSale && (
                      <p className="font-sans text-[10px] text-amber-400/90 mt-0.5">
                        Спрян от продажба (lib/products.ts) — сайтът показва „Изчерпан"
                      </p>
                    )}
                  </div>

                  {/* Преброено / Запазено / Налично за продажба (owner 12.12.2026) */}
                  <div className="flex flex-col items-end flex-shrink-0 leading-tight w-28">
                    <span className="font-sans text-[10px] text-white/30" title={counts[row.slug]?.at ? `${shortWhen(counts[row.slug]!.at)}${counts[row.slug]?.by ? " · " + counts[row.slug]!.by : ""}` : "още не е преброено"}>
                      Преброено <span className="text-white/80">{counts[row.slug]?.counted ?? "—"}</span>
                    </span>
                    <span className="font-sans text-[10px] text-white/30">Запазено <span className="text-amber-300/80">{reservedNow[row.slug] ?? 0}</span></span>
                    <span className="font-sans text-[10px] text-white/30">За продажба <span className={available === 0 ? "text-red-400" : available <= 5 ? "text-amber-400" : "text-emerald-400"}>{available}</span></span>
                    {counts[row.slug]?.at && <span className="font-sans text-[9px] text-white/20">{shortWhen(counts[row.slug]!.at)}</span>}
                  </div>

                  {/* Stock dot */}
                  <StockDot qty={available} />

                  {canCount && (
                    <div className="flex flex-col items-center gap-0.5 flex-shrink-0">
                      <span className="text-[9px] text-white/30 font-sans">на рафта</span>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={99999}
                        placeholder="бр."
                        value={countIn[row.slug] ?? ""}
                        onChange={(e) => setCountIn((c) => ({ ...c, [row.slug]: e.target.value }))}
                        title="Преброено на рафта: наличното за продажба = преброено − запазено"
                        className="w-16 sm:w-20 bg-white/5 border border-white/15 px-2 py-2 text-white text-sm text-center focus:outline-none focus:border-white/40 transition-colors font-sans"
                      />
                    </div>
                  )}

                  {/* Unit cost input (only once wallet_inventory.unit_cost exists) */}
                  {canCount && costEnabled && <div className="flex flex-col items-center gap-0.5 flex-shrink-0">
                    <span className="text-[9px] text-white/30 font-sans">€себест.</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      placeholder="—"
                      value={unitCosts[row.slug] ?? ""}
                      onChange={(e) => setUnitCosts((u) => ({ ...u, [row.slug]: e.target.value }))}
                      onBlur={() => { if ((unitCosts[row.slug] ?? "") !== (row.unit_cost != null ? String(row.unit_cost) : "")) handleCost(row.slug); }}
                      title="Доставна цена (себестойност) в EUR - записва се при излизане от полето"
                      className="w-14 bg-amber-500/5 border border-amber-500/20 px-2 py-2 text-amber-200/80 text-sm text-center focus:outline-none focus:border-amber-400/50 transition-colors font-sans"
                    />
                  </div>}

                  {canCount && (
                    <button
                      onClick={() => handleCount(row.slug)}
                      disabled={saving[row.slug] || (countIn[row.slug] ?? "") === ""}
                      className={`flex-shrink-0 px-3 sm:px-4 py-2 text-[10px] font-sans tracking-[0.15em] uppercase transition-colors ${
                        saved[row.slug]
                          ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/25"
                          : "bg-white text-[#0a0e1f] hover:bg-white/85"
                      } disabled:opacity-40`}
                    >
                      {saving[row.slug] ? "..." : saved[row.slug] ? "✓ Записано" : "Преброено"}
                    </button>
                  )}

                  {(errors[row.slug] || countMsg[row.slug] || drafts[row.slug]) && (
                    <div className="flex flex-col gap-1 flex-shrink-0 max-w-[260px]">
                      {errors[row.slug] && <p className="text-red-400 text-[10px] font-sans">{errors[row.slug]}</p>}
                      {countMsg[row.slug] && <p className={`text-[10px] font-sans ${countMsg[row.slug].startsWith("✓") ? "text-emerald-400" : "text-amber-300"}`}>{countMsg[row.slug]}</p>}
                      {drafts[row.slug] && (
                        <p className="text-[10px] font-sans text-sky-300">
                          {drafts[row.slug]!.by} преброи {drafts[row.slug]!.counted} бр. ({shortWhen(drafts[row.slug]!.at)})
                          {canCount && (
                            <button onClick={() => handleCount(row.slug, { id: drafts[row.slug]!.id, counted: drafts[row.slug]!.counted })} disabled={saving[row.slug]}
                              className="ml-2 px-2 py-0.5 border border-sky-300/40 text-sky-200 hover:bg-sky-300/10 disabled:opacity-40">Приложи</button>
                          )}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Discount controls */}
                  <div className="flex items-center gap-1.5 border-l border-white/10 pl-3 flex-shrink-0">
                    {/* % / € mode toggle */}
                    <div className="flex flex-col flex-shrink-0 border border-white/12 overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setDiscountMode((m) => ({ ...m, [row.slug]: "percent" }))}
                        className={`px-1.5 py-1 text-[9px] font-sans transition-colors ${
                          mode === "percent" ? "bg-white text-[#0a0e1f]" : "bg-transparent text-white/40 hover:text-white/70"
                        }`}
                      >
                        %
                      </button>
                      <button
                        type="button"
                        onClick={() => setDiscountMode((m) => ({ ...m, [row.slug]: "fixed" }))}
                        className={`px-1.5 py-1 text-[9px] font-sans transition-colors border-t border-white/12 ${
                          mode === "fixed" ? "bg-white text-[#0a0e1f]" : "bg-transparent text-white/40 hover:text-white/70"
                        }`}
                      >
                        €
                      </button>
                    </div>

                    <div className="flex flex-col items-center gap-0.5">
                      {mode === "percent" ? (
                        <input
                          type="text"
                          inputMode="numeric"
                          placeholder="%"
                          value={discountPct[row.slug] ?? ""}
                          onChange={(e) =>
                            setDiscountPct((d) => ({ ...d, [row.slug]: e.target.value }))
                          }
                          className="w-12 bg-white/5 border border-white/15 px-2 py-2 text-white text-sm text-center focus:outline-none focus:border-white/40 transition-colors font-sans"
                        />
                      ) : (
                        <input
                          type="text"
                          inputMode="decimal"
                          placeholder="€"
                          value={fixedPrice[row.slug] ?? ""}
                          onChange={(e) =>
                            setFixedPrice((f) => ({ ...f, [row.slug]: e.target.value }))
                          }
                          className="w-16 bg-white/5 border border-white/15 px-2 py-2 text-white text-sm text-center focus:outline-none focus:border-white/40 transition-colors font-sans"
                        />
                      )}
                      {previewPrice && (
                        <p className="text-[10px] text-white/55 font-sans mt-0.5">
                          €{rowPrice!.price} → €{previewPrice}
                        </p>
                      )}
                    </div>
                    <button
                      onClick={() => handleDiscount(row.slug)}
                      disabled={busy[row.slug]}
                      className="flex-shrink-0 px-3 py-2 text-[10px] font-sans tracking-[0.15em] uppercase bg-white/8 text-white/60 hover:bg-white/15 hover:text-white border border-white/12 transition-colors disabled:opacity-40"
                    >
                      {busy[row.slug] ? "..." : "Приложи"}
                    </button>
                    {rowPrice?.originalPrice && (
                      <button
                        onClick={() => handleReset(row.slug)}
                        disabled={busy[row.slug]}
                        title="Restore original price"
                        className="flex-shrink-0 px-2 py-2 text-[12px] bg-white/5 text-white/40 hover:bg-white/12 hover:text-white/80 border border-white/10 transition-colors disabled:opacity-40"
                      >
                        {busy[row.slug] ? "..." : "↺"}
                      </button>
                    )}
                  </div>

                  {discountMsg[row.slug] && (
                    <p className={`text-[10px] font-sans flex-shrink-0 ${discountMsg[row.slug].startsWith("✓") ? "text-emerald-400" : "text-red-400"}`}>
                      {discountMsg[row.slug]}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
