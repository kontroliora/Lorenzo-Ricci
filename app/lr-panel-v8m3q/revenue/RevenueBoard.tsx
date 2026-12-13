"use client";
import { useState, useTransition } from "react";
import type { RevenueData, RevenuePeriod, ComplaintPeriod } from "@/lib/revenue";
import { EUR_RON } from "@/lib/ro/config";
import type { ProductRevenue } from "@/lib/revenue-products";
import { ProductRevenueBlock } from "./ProductRevenueBlock";
import type { SpendPeriods, SpendSource } from "@/lib/roas";
import type { FinanceSummary, FinanceSettings, PeriodTax } from "@/lib/finance";
import { saveFinanceSettingsAction } from "./actions";
import { fmtNum, fmtEur0, fmtEur2, fmtLei0 } from "@/lib/num-format";

const eur2 = fmtEur2;
const eur0 = fmtEur0;
const lei0 = fmtLei0;

// One euro total for both markets: the Bulgarian figures are euro, the Romanian ones are lei and are converted at the owner's rate
// (1 EUR = 5.25 RON). Romania also keeps its own row below. `ro` is absent until supabase/owner_revenue_ro.sql has been run.
const sumPeriods = (bg: RevenuePeriod, ro?: RevenuePeriod): RevenuePeriod => ({
  revenue: bg.revenue + (ro?.revenue ?? 0) / EUR_RON,
  collected: bg.collected + (ro?.collected ?? 0) / EUR_RON,
  shipping: bg.shipping + (ro?.shipping ?? 0) / EUR_RON,
  count: bg.count + (ro?.count ?? 0),
});

export function RevenueBoard({ data, products, spend, finance }: { data: RevenueData; products?: ProductRevenue | null; spend?: SpendPeriods | null; finance?: FinanceSummary | null }) {
  const cur = sumPeriods(data.current_month, data.ro?.current_month);
  const last = sumPeriods(data.last_month, data.ro?.last_month);
  const all = sumPeriods(data.all_time, data.ro?.all_time);
  const avg = cur.count > 0 ? cur.revenue / cur.count : 0;
  const goodsPct = cur.collected > 0 ? (cur.revenue / cur.collected) * 100 : 0;
  const shipPct = 100 - goodsPct;
  const top = data.top_products ?? [];
  const maxTop = Math.max(1, ...top.map((p) => p.revenue));
  // Рекламации — already taken OFF the figures above (lib/revenue.ts). Shown here so
  // the gross number and the deduction stay visible. Romanian claims are in lei and
  // come in at the owner's rate, same as the turnover itself.
  const claims = (k: "current_month" | "last_month" | "all_time"): ComplaintPeriod => ({
    amount: (data.complaints?.[k].amount ?? 0) + (data.complaints_ro?.[k].amount ?? 0) / EUR_RON,
    count: (data.complaints?.[k].count ?? 0) + (data.complaints_ro?.[k].count ?? 0),
  });
  const curClaims = claims("current_month");
  const allClaims = claims("all_time");

  return (
    <main className="max-w-5xl mx-auto px-4 sm:px-6 py-6 flex flex-col gap-4">
      {/* Owner-only lock note */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, background: "rgba(250,199,117,0.08)", border: "0.5px solid rgba(250,199,117,0.3)", borderRadius: 10, padding: "9px 14px" }}>
        <span style={{ color: "#FAC775", fontSize: 14 }} aria-hidden>🔒</span>
        <span style={{ color: "rgba(255,255,255,0.7)", fontSize: 12 }}>Оборот · вижда се <b style={{ color: "#fff" }}>само от теб</b> (owner) — служителят няма достъп, нито до страницата, нито до числата.</span>
      </div>

      <a href="/lr-panel-v8m3q/revenue/audit" style={{ alignSelf: "flex-end", color: "#85B7EB", fontSize: 12 }}>Проверка срещу Еконт, Stripe и Meta →</a>

      {/* Hero — current-month product revenue */}
      <div style={{ background: "rgba(250,199,117,0.1)", border: "1px solid rgba(250,199,117,0.4)", borderRadius: 12, padding: "16px 20px" }}>
        <div style={{ color: "rgba(255,255,255,0.55)", fontSize: 11, textTransform: "uppercase", letterSpacing: "0.1em" }}>Оборот от стока · текущ месец</div>
        <div style={{ color: "#FAC775", fontSize: 34, fontWeight: 500, margin: "4px 0 2px" }}>{eur2(cur.revenue)}</div>
        <div style={{ color: "rgba(255,255,255,0.5)", fontSize: 12 }}>
          {cur.count} {cur.count === 1 ? "доставена пратка" : "доставени пратки"}
          {cur.count > 0 && <> · средно {eur2(avg)} / поръчка</>}
          {" · "}<span style={{ color: "rgba(255,255,255,0.35)" }}>без доставката (тя отива към куриера)</span>
        </div>
        {curClaims.amount > 0 && (
          <div style={{ color: "rgba(255,255,255,0.5)", fontSize: 12, marginTop: 4 }}>
            брутно {eur2(cur.revenue + curClaims.amount)} · <span style={{ color: "#C9A7F5" }}>рекламации −{eur2(curClaims.amount)}</span>{" "}
            <span style={{ color: "rgba(255,255,255,0.35)" }}>({curClaims.count} {curClaims.count === 1 ? "върната пратка" : "върнати пратки"}) · сумата горе е вече без тях</span>
          </div>
        )}
        {data.ro && (
          <div style={{ color: "rgba(255,255,255,0.5)", fontSize: 12, marginTop: 4 }}>
            🇧🇬 България <b style={{ color: "#fff" }}>{eur2(data.current_month.revenue)}</b> · 🇷🇴 Румъния <b style={{ color: "#fff" }}>{lei0(data.ro.current_month.revenue)}</b> ≈ {eur2(data.ro.current_month.revenue / EUR_RON)}
          </div>
        )}
      </div>

      {/* Periods */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10 }}>
        <PeriodCard label="Текущ месец" p={cur} roEur={data.ro ? data.ro.current_month.revenue / EUR_RON : undefined} />
        <PeriodCard label="Минал месец" p={last} roEur={data.ro ? data.ro.last_month.revenue / EUR_RON : undefined} />
        <PeriodCard label="От началото" p={all} roEur={data.ro ? data.ro.all_time.revenue / EUR_RON : undefined} />
      </div>

      {/* Рекламации — доставени пратки, върнати от клиента (supabase/orders_complaints.sql).
          Сумите вече са извадени от оборота по-горе; тук се вижда колко са. */}
      {allClaims.amount > 0 && (
        <div style={{ background: "rgba(201,167,245,0.08)", border: "0.5px solid rgba(201,167,245,0.3)", borderRadius: 10, padding: "13px 16px" }}>
          <div style={{ color: "rgba(255,255,255,0.4)", fontSize: 10, letterSpacing: "0.14em", textTransform: "uppercase", marginBottom: 10 }}>Рекламации · извадени от оборота</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10 }}>
            {(["current_month", "last_month", "all_time"] as const).map((k, i) => {
              const c = claims(k);
              const gross = [cur, last, all][i].revenue + c.amount;
              return (
                <div key={k} style={{ background: "rgba(255,255,255,0.04)", borderRadius: 10, padding: "12px 14px" }}>
                  <div style={{ color: "rgba(255,255,255,0.4)", fontSize: 10, textTransform: "uppercase", letterSpacing: "0.08em" }}>{["Текущ месец", "Минал месец", "От началото"][i]}</div>
                  <div style={{ color: "#C9A7F5", fontSize: 20, fontWeight: 500, marginTop: 3 }}>{c.amount > 0 ? `−${eur2(c.amount)}` : "€0.00"}</div>
                  <div style={{ color: "rgba(255,255,255,0.45)", fontSize: 11 }}>
                    {c.count} {c.count === 1 ? "рекламация" : "рекламации"}
                    {gross > 0 && <> · {Math.round((c.amount / gross) * 1000) / 10}% от брутния оборот</>}
                  </div>
                </div>
              );
            })}
          </div>
          <div style={{ color: "rgba(255,255,255,0.35)", fontSize: 11, marginTop: 8, lineHeight: 1.5 }}>
            Завеждат се от поръчката в <a href="/lr-panel-v8m3q/orders" style={{ color: "#C9A7F5" }}>Поръчки → Рекламации</a>. Периодът е по датата на рекламацията (не на доставката),
            затова една върната пратка от минал месец пада от оборота на текущия. Неприетите рекламации не вадят нищо.
            <b style={{ color: "rgba(255,255,255,0.55)" }}> По продукти и Топ продукти по-долу са брутни</b> — рекламациите не са извадени от тях.
          </div>
        </div>
      )}

      {/* Profit after ads (owner, 12.11.2026): goods revenue of delivered parcels minus the ad spend of the same period (Meta's daily
          spend, manual entries only for days without Meta data - same source as the ROAS tab). No cost of goods in the data. */}
      {spend && (
        <div style={{ background: "rgba(255,255,255,0.03)", border: "0.5px solid rgba(255,255,255,0.1)", borderRadius: 10, padding: "13px 16px" }}>
          <div style={{ color: "rgba(255,255,255,0.4)", fontSize: 10, letterSpacing: "0.14em", textTransform: "uppercase", marginBottom: 10 }}>Печалба след реклама · оборот от стока − разход за реклама</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
            <ProfitCard label="Текущ месец" revenue={cur.revenue} spend={spend.current_month.spend} source={spend.current_month.source}
              ifShipped={products ? products.totals.month.delivered.revenue + products.totals.month.inMotion.revenue : undefined} />
            <ProfitCard label="Минал месец" revenue={last.revenue} spend={spend.last_month.spend} source={spend.last_month.source} />
            <ProfitCard label="От началото" revenue={all.revenue} spend={spend.all_time.spend} source={spend.all_time.source}
              since={spend.all_time.since} />
          </div>
          <div style={{ color: "rgba(255,255,255,0.35)", fontSize: 11, marginTop: 8, lineHeight: 1.5 }}>
            Оборотът е само от доставени пратки (по датата на доставяне), рекламата е по дните, в които е похарчена (Meta, синхронизира се всяка сутрин;
            ръчните записи от ROAS се ползват само за дни без данни от Meta). <b style={{ color: "rgba(255,255,255,0.55)" }}>Цената на стоката не е извадена</b> — в системата няма доставни цени.
          </div>
        </div>
      )}

      {/* ── Tax & net profit section ──────────────────────────────────────── */}
      {finance && <TaxSection finance={finance} cur={cur} last={last} all={all} />}

      {/* Breakdown — current month */}
      <div style={{ background: "rgba(255,255,255,0.03)", border: "0.5px solid rgba(255,255,255,0.1)", borderRadius: 10, padding: "13px 16px" }}>
        <div style={{ color: "rgba(255,255,255,0.4)", fontSize: 10, letterSpacing: "0.14em", textTransform: "uppercase", marginBottom: 10 }}>Разбивка · текущ месец</div>
        <div style={{ display: "flex", height: 10, borderRadius: 5, overflow: "hidden", marginBottom: 10, background: "rgba(255,255,255,0.06)" }}>
          <div style={{ width: `${goodsPct}%`, background: "#FAC775" }} />
          <div style={{ width: `${shipPct}%`, background: "rgba(133,183,235,0.7)" }} />
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", fontSize: 13 }}>
          <span style={{ color: "#FAC775" }}>● Оборот от стока <b>{eur2(cur.revenue)}</b> <span style={{ color: "rgba(255,255,255,0.4)" }}>(твоят приход)</span></span>
          <span style={{ color: "#85B7EB" }}>● Доставка <b>{eur2(cur.shipping)}</b> <span style={{ color: "rgba(255,255,255,0.4)" }}>(към Еконт и румънския куриер)</span></span>
          <span style={{ color: "rgba(255,255,255,0.7)" }}>Общо събрано <b style={{ color: "#fff" }}>{eur2(cur.collected)}</b></span>
        </div>
      </div>

      {/* Per category / every product - delivered, in motion, waiting; 1+1 and discounts taken off (lib/revenue-products.ts).
          Falls back to the old top-8 list only if that read fails. */}
      {products ? <ProductRevenueBlock data={products} /> : top.length > 0 && (

        <div style={{ background: "rgba(255,255,255,0.03)", border: "0.5px solid rgba(255,255,255,0.1)", borderRadius: 10, padding: "13px 16px" }}>
          <div style={{ color: "rgba(255,255,255,0.4)", fontSize: 10, letterSpacing: "0.14em", textTransform: "uppercase", marginBottom: 10 }}>Топ продукти по оборот · от началото · само България (евро)</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {top.map((p) => (
              <div key={p.name} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span style={{ flex: 1, color: "#fff", fontSize: 13, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {p.name} <span style={{ color: "rgba(255,255,255,0.4)" }}>· {Math.round(p.qty)} бр</span>
                </span>
                <span style={{ width: 120, height: 6, background: "rgba(250,199,117,0.15)", borderRadius: 3, overflow: "hidden", flexShrink: 0 }}>
                  <span style={{ display: "block", width: `${Math.max(4, (p.revenue / maxTop) * 100)}%`, height: "100%", background: "#FAC775" }} />
                </span>
                <span style={{ color: "#FAC775", fontSize: 13, width: 66, textAlign: "right", flexShrink: 0 }}>{eur0(p.revenue)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Romania - its own row, in lei (already included in the euro totals above at the owner's rate) */}
      {data.ro && data.ro.all_time.count > 0 && (
        <div style={{ background: "rgba(255,255,255,0.03)", border: "0.5px solid rgba(255,255,255,0.1)", borderRadius: 10, padding: "13px 16px" }}>
          <div style={{ color: "rgba(255,255,255,0.4)", fontSize: 10, letterSpacing: "0.14em", textTransform: "uppercase", marginBottom: 10 }}>🇷🇴 Румъния · отделен ред в леи (влиза в общите суми в € по курс {EUR_RON})</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10 }}>
            {([["Текущ месец", data.ro.current_month], ["Минал месец", data.ro.last_month], ["От началото", data.ro.all_time]] as const).map(([label, p]) => (
              <div key={label} style={{ background: "rgba(255,255,255,0.04)", borderRadius: 10, padding: "12px 14px" }}>
                <div style={{ color: "rgba(255,255,255,0.4)", fontSize: 10, textTransform: "uppercase", letterSpacing: "0.08em" }}>{label}</div>
                <div style={{ color: "#FAC775", fontSize: 20, fontWeight: 500, marginTop: 3 }}>{lei0(p.revenue)}</div>
                <div style={{ color: "rgba(255,255,255,0.45)", fontSize: 11 }}>{p.count} {p.count === 1 ? "пратка" : "пратки"} · ≈ {eur0(p.revenue / EUR_RON)} · {lei0(p.collected)} събрано</div>
              </div>
            ))}
          </div>
          <div style={{ color: "rgba(255,255,255,0.35)", fontSize: 11, marginTop: 8 }}>Оборот от стока без доставката. В € по курс {EUR_RON} лея за €1.</div>
        </div>
      )}

      {/* Footer note */}
      <div style={{ display: "flex", alignItems: "flex-start", gap: 8, background: "rgba(133,183,235,0.08)", border: "0.5px solid rgba(133,183,235,0.25)", borderRadius: 10, padding: "11px 14px" }}>
        <span style={{ color: "#85B7EB", fontSize: 14, flexShrink: 0 }} aria-hidden>ℹ</span>
        <span style={{ fontSize: 12, color: "rgba(255,255,255,0.7)", lineHeight: 1.55 }}>
          Брои се <b style={{ color: "#fff" }}>само завършени</b> (реално взети: за България потвърдени от Еконт, за Румъния отбелязани ръчно като „Доставена"). Изпратени/върнати/отказани не влизат. Общото в € е България + Румъния (лей ÷ {EUR_RON}). Периодите са по датата на доставяне, българско време. „Оборот от стока" е след промо кодове, без доставката.
        </span>
      </div>
    </main>
  );
}

// ── Formatting helpers (space thousands, NO period) ───────────────────────────
const groupThousands = (n: number) => fmtNum(Math.round(Math.abs(n)));   // 1 600 (lib/num-format.ts)
const taxEur = (n: number) => "€" + groupThousands(n);
const taxEurSigned = (n: number, forceSign = false) => {
  if (n < 0) return "−" + taxEur(n);
  return (forceSign ? "+" : "") + taxEur(n);
};

// ── Tax section ───────────────────────────────────────────────────────────────

const VAT_THRESHOLD = 51_130;

function TaxSection({ finance, cur, last, all }: {
  finance: FinanceSummary;
  cur: RevenuePeriod;
  last: RevenuePeriod;
  all: RevenuePeriod;
}) {
  const [showSettings, setShowSettings] = useState(false);
  const [settingsKey, setSettingsKey] = useState(0);

  const pct = finance.settings.vat_rate;
  const corpPct = finance.settings.corporate_tax_rate;
  const divPct = finance.settings.dividend_tax_rate;

  // VAT threshold tracker
  const ytd = finance.ytd_taxable_revenue;
  const thresholdPct = Math.min((ytd / VAT_THRESHOLD) * 100, 100);
  const isRegistered = finance.settings.vat_registered;
  const over80 = !isRegistered && ytd >= VAT_THRESHOLD * 0.8;
  const overThreshold = !isRegistered && ytd >= VAT_THRESHOLD;

  const missingCount = finance.missing_cost_names.length;

  const labels = ["Текущ месец", "Минал месец", "От началото"] as const;
  const periods: PeriodTax[] = [finance.current_month, finance.last_month, finance.all_time];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {/* Missing costs warning */}
      {missingCount > 0 && (
        <div style={{ background: "rgba(250,199,117,0.08)", border: "0.5px solid rgba(250,199,117,0.4)", borderRadius: 10, padding: "10px 14px", display: "flex", alignItems: "flex-start", gap: 8 }}>
          <span style={{ color: "#FAC775", fontSize: 14 }}>⚠</span>
          <span style={{ color: "rgba(255,255,255,0.75)", fontSize: 12 }}>
            <b style={{ color: "#FAC775" }}>{missingCount} {missingCount === 1 ? "продукт" : "продукта"} без доставна цена</b> – печалбата е завишена.{" "}
            <a href="/lr-panel-v8m3q/inventory" style={{ color: "#85B7EB", textDecoration: "underline" }}>Въведи в Инвентар →</a>
          </span>
        </div>
      )}

      {/* Before supabase/finance_settings.sql: say what is a default, never pretend the numbers are configured */}
      {(!finance.schema.settings_table || !finance.schema.unit_cost_column) && (
        <div data-testid="finance-schema-note" style={{ background: "rgba(133,183,235,0.08)", border: "0.5px solid rgba(133,183,235,0.35)", borderRadius: 10, padding: "10px 14px", color: "rgba(255,255,255,0.75)", fontSize: 12, lineHeight: 1.55 }}>
          <b style={{ color: "#85B7EB" }}>Финансовите настройки още не са създадени в базата</b> (supabase/finance_settings.sql).{" "}
          {!finance.schema.settings_table && "Ползват се стойностите по подразбиране и „Настройки“ не може да се запише. "}
          {!finance.schema.unit_cost_column && "Себестойност по продукт още няма – ползва се стойността по категория."}
        </div>
      )}

      {/* Section header */}
      <div style={{ background: "rgba(255,255,255,0.03)", border: "0.5px solid rgba(255,255,255,0.1)", borderRadius: 10, padding: "13px 16px" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: showSettings ? 12 : 0 }}>
          <div style={{ color: "rgba(255,255,255,0.4)", fontSize: 10, letterSpacing: "0.14em", textTransform: "uppercase" }}>
            Данъци и чиста печалба
          </div>
          <button
            onClick={() => { setShowSettings((v) => !v); setSettingsKey((k) => k + 1); }}
            title="Данъчни настройки"
            style={{ background: showSettings ? "rgba(250,199,117,0.15)" : "rgba(255,255,255,0.06)", border: `0.5px solid ${showSettings ? "rgba(250,199,117,0.4)" : "rgba(255,255,255,0.12)"}`, borderRadius: 7, padding: "5px 10px", color: showSettings ? "#FAC775" : "rgba(255,255,255,0.5)", fontSize: 13, cursor: "pointer", display: "flex", alignItems: "center", gap: 5 }}
          >
            ⚙ <span style={{ fontSize: 11, letterSpacing: "0.1em", textTransform: "uppercase" }}>Настройки</span>
          </button>
        </div>

        {showSettings && (
          <FinanceSettingsPanel
            key={settingsKey}
            initial={finance.settings}
            onSaved={() => setShowSettings(false)}
          />
        )}
      </div>

      {/* 13.12.2026 (owner): the profit is shown ONLY in the period block at the top, from the money that really came in. The old
          three cards (by delivery date, Econt as a guess) gave a second, different profit for the same month - hidden. */}
      <div style={{ color: "rgba(255,255,255,0.5)", fontSize: 12 }}>Печалбата се вижда горе, в блока „Печалба“ за избрания период – от реално влезлите пари и реалните такси на Еконт.</div>
      <div style={{ display: "none" }}>
        {periods.map((p, i) => (
          <TaxWaterfallCard
            key={labels[i]}
            label={labels[i]}
            p={p}
            vatPct={pct}
            corpPct={corpPct}
            divPct={divPct}
            vatRegistered={isRegistered}
          />
        ))}
      </div>

      {/* VAT threshold tracker */}
      <div style={{
        background: overThreshold ? "rgba(239,68,68,0.08)" : over80 ? "rgba(245,158,11,0.08)" : "rgba(255,255,255,0.03)",
        border: `0.5px solid ${overThreshold ? "rgba(239,68,68,0.4)" : over80 ? "rgba(245,158,11,0.4)" : "rgba(255,255,255,0.1)"}`,
        borderRadius: 10, padding: "13px 16px",
      }}>
        <div style={{ color: "rgba(255,255,255,0.4)", fontSize: 10, letterSpacing: "0.14em", textTransform: "uppercase", marginBottom: 8 }}>
          ДДС праг 2026 · облагаем оборот от 01.01
        </div>
        <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 6 }}>
          <span style={{ color: overThreshold ? "#F87171" : over80 ? "#FBBF24" : "#FAC775", fontSize: 22, fontWeight: 500 }}>
            {taxEur(ytd)}
          </span>
          <span style={{ color: "rgba(255,255,255,0.4)", fontSize: 12 }}>
            от €{groupThousands(VAT_THRESHOLD)} · {Math.round(thresholdPct)}%
          </span>
        </div>
        <div style={{ height: 8, background: "rgba(255,255,255,0.08)", borderRadius: 4, overflow: "hidden", marginBottom: 6 }}>
          <div style={{
            height: "100%", borderRadius: 4,
            width: `${thresholdPct}%`,
            background: overThreshold ? "#EF4444" : over80 ? "#F59E0B" : "#4ADE80",
            transition: "width 0.4s ease",
          }} />
        </div>
        {overThreshold && (
          <div style={{ color: "#F87171", fontSize: 12 }}>
            ⚠ Прагът е надхвърлен — регистрацията по ДДС е задължителна в 7-дневен срок
          </div>
        )}
        {over80 && !overThreshold && (
          <div style={{ color: "#FBBF24", fontSize: 12 }}>
            ⚠ Приближаваш ДДС прага — над 80%. Следи внимателно оборота.
          </div>
        )}
        {isRegistered && (
          <div style={{ color: "rgba(255,255,255,0.35)", fontSize: 11 }}>Регистриран по ДДС{finance.settings.vat_registration_date ? ` от ${finance.settings.vat_registration_date}` : ""}.</div>
        )}
      </div>

      <div style={{ color: "rgba(255,255,255,0.3)", fontSize: 11, lineHeight: 1.6 }}>
        Реклама: същите разходи като в таба ROAS (Meta + ръчно въведените там). Еконт и върнатите пратки: по стойностите от „Настройки“
        (Еконт не дава цена на пратка в данните ни). Stripe: {finance.stripe_source === "api" ? "реалните такси от Stripe за всяко картово плащане" : finance.stripe_source === "settings" ? "по % + фиксирана сума от „Настройки“ (Stripe не можа да се прочете)" : "неизвестни – Stripe не можа да се прочете и няма резервна стойност в „Настройки“"}.{" "}
        Корпоративният данък е годишен — месечната стойност е ориентировъчна. Дивидентът се облага при разпределяне.
      </div>
    </div>
  );
}

// ── Waterfall card ────────────────────────────────────────────────────────────

function TaxWaterfallCard({ label, p, vatPct, corpPct, divPct, vatRegistered }: {
  label: string; p: PeriodTax;
  vatPct: number; corpPct: number; divPct: number;
  vatRegistered: boolean;
}) {
  const isLoss = p.profit_before_tax < 0;
  const netColor = p.net_to_owner >= 0 ? "#4ADE80" : "#F87171";

  const Row = ({ lbl, val, sub, dim }: { lbl: string; val: string; sub?: string; dim?: boolean }) => (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", padding: "3px 0", borderBottom: "0.5px solid rgba(255,255,255,0.05)" }}>
      <span style={{ color: dim ? "rgba(255,255,255,0.3)" : "rgba(255,255,255,0.65)", fontSize: 12 }}>{lbl}</span>
      <span style={{ color: dim ? "rgba(255,255,255,0.3)" : "rgba(255,255,255,0.8)", fontSize: 12, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
        {val}{sub && <span style={{ color: "rgba(255,255,255,0.3)", fontSize: 10, marginLeft: 4 }}>{sub}</span>}
      </span>
    </div>
  );

  return (
    <div style={{ background: "rgba(255,255,255,0.04)", borderRadius: 10, padding: "14px 16px" }}>
      <div style={{ color: "rgba(255,255,255,0.4)", fontSize: 10, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 10 }}>{label}</div>

      <Row lbl="Приходи от стока" val={taxEur(p.goods_revenue)} />
      <Row lbl="+Доставка, платена от клиенти" val={p.delivery_revenue > 0 ? `+${taxEur(p.delivery_revenue)}` : "€0"} dim={p.delivery_revenue === 0} />
      <Row lbl="= Оборот бруто" val={taxEur(p.gross_revenue)} />
      {vatRegistered && <Row lbl={`−ДДС (${vatPct}%)`} val={`−${taxEur(p.vat)}`} sub={`= ${taxEur(p.net_revenue)} нето`} />}
      <Row lbl="−Стока (COGS)" val={p.cogs > 0 ? `−${taxEur(p.cogs)}` : "€0"} dim={p.cogs === 0} />
      <Row lbl="−Реклама (Meta)" val={p.ad_spend > 0 ? `−${taxEur(p.ad_spend)}` : "€0"} dim={p.ad_spend === 0} />
      <Row lbl={`−Еконт доставка (${p.parcels} ${p.parcels === 1 ? "пратка" : "пратки"})`}
        val={p.econt_delivery == null ? "в Настройки" : p.econt_delivery > 0 ? `−${taxEur(p.econt_delivery)}` : "€0"} dim={!p.econt_delivery} />
      <Row lbl={`−Еконт такса НП (от ${taxEur(p.cod_collected)})`}
        val={p.econt_cod_fee == null ? "в Настройки" : p.econt_cod_fee > 0 ? `−${taxEur(p.econt_cod_fee)}` : "€0"} dim={!p.econt_cod_fee} />
      <Row lbl={`−Върнати/отказани (${p.returns_count} × до и обратно)`}
        val={p.returns_cost == null ? "в Настройки" : p.returns_cost > 0 ? `−${taxEur(p.returns_cost)}` : "€0"} dim={!p.returns_cost} />
      <Row lbl={`−Stripe такси (${p.card_orders} с карта)`}
        val={p.stripe_fees == null ? "неизвестни" : p.stripe_fees > 0 ? `−${taxEur(p.stripe_fees)}` : "€0"} dim={!p.stripe_fees}
        sub={p.stripe_fee_orders_missing > 0 && p.stripe_fees != null ? `${p.stripe_fee_orders_missing} без данни` : undefined} />

      <div style={{ padding: "5px 0", display: "flex", justifyContent: "space-between" }}>
        <span style={{ color: "rgba(255,255,255,0.5)", fontSize: 11 }}>Печалба преди данък</span>
        <span style={{ color: isLoss ? "#F87171" : "rgba(255,255,255,0.75)", fontSize: 12, fontVariantNumeric: "tabular-nums" }}>
          {taxEurSigned(p.profit_before_tax)}
        </span>
      </div>

      {isLoss ? (
        <div style={{ color: "rgba(255,255,255,0.3)", fontSize: 11, padding: "3px 0" }}>При загуба данъците са €0</div>
      ) : (
        <>
          <Row lbl={`−Корп. данък (${corpPct}%)`} val={`−${taxEur(p.corporate_tax)}`} sub={`= ${taxEur(p.profit_after_tax)}`} />
          <Row lbl={`−Данък дивидент (${divPct}%)`} val={`−${taxEur(p.dividend_tax)}`} />
        </>
      )}

      <div style={{ marginTop: 10, paddingTop: 10, borderTop: "0.5px solid rgba(255,255,255,0.1)" }}>
        <div style={{ color: "rgba(255,255,255,0.4)", fontSize: 10, textTransform: "uppercase", letterSpacing: "0.1em" }}>Чисто за теб</div>
        <div style={{ color: netColor, fontSize: 28, fontWeight: 600, fontVariantNumeric: "tabular-nums", marginTop: 3 }}>
          {taxEurSigned(p.net_to_owner)}
        </div>
        <div style={{ color: "rgba(255,255,255,0.3)", fontSize: 11 }}>ако изтеглиш всичко като дивидент</div>
      </div>
    </div>
  );
}

// ── Finance settings inline form ──────────────────────────────────────────────

function FinanceSettingsPanel({ initial, onSaved }: { initial: FinanceSettings; onSaved: () => void }) {
  const [s, setS] = useState<FinanceSettings>(initial);
  const [raw, setRaw] = useState<Partial<Record<keyof FinanceSettings, string>>>({});   // what is typed ("1," / "1.5"), parsed into s
  const [msg, setMsg] = useState("");
  const [busy, run] = useTransition();

  const set = (key: keyof FinanceSettings, val: unknown) => setS((prev) => ({ ...prev, [key]: val }));

  const save = () => run(async () => {
    setMsg("");
    const r = await saveFinanceSettingsAction(s);
    if (!r.ok) { setMsg(r.error ?? "Грешка"); return; }
    setMsg("✓ Запазено");
    setTimeout(onSaved, 800);
  });

  const inp = "background:rgba(255,255,255,0.05);border:0.5px solid rgba(255,255,255,0.15);borderRadius:6px;padding:6px 10px;color:#fff;fontSize:12px;outline:none;width:100%";
  const field = (label: string, children: React.ReactNode) => (
    <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <span style={{ color: "rgba(255,255,255,0.4)", fontSize: 10, textTransform: "uppercase", letterSpacing: "0.1em" }}>{label}</span>
      {children}
    </label>
  );

  const numField = (label: string, key: keyof FinanceSettings, placeholder?: string) => field(label,
    <input type="text" inputMode="decimal" placeholder={placeholder ?? "0"} value={raw[key] ?? (s[key] == null ? "" : String(s[key]))}
      onChange={(e) => { setRaw((r) => ({ ...r, [key]: e.target.value })); const v = e.target.value.trim().replace(",", "."); set(key, v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null); }}
      style={{ background: "rgba(255,255,255,0.05)", border: "0.5px solid rgba(255,255,255,0.15)", borderRadius: 6, padding: "6px 10px", color: "#fff", fontSize: 12, outline: "none", width: "100%", colorScheme: "dark" }} />
  );

  const inpStyle: React.CSSProperties = { background: "rgba(255,255,255,0.05)", border: "0.5px solid rgba(255,255,255,0.15)", borderRadius: 6, padding: "6px 10px", color: "#fff", fontSize: 12, outline: "none", width: "100%", colorScheme: "dark" as never };

  return (
    <div style={{ borderTop: "0.5px solid rgba(255,255,255,0.1)", paddingTop: 14, display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
        {/* VAT */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ color: "rgba(255,255,255,0.5)", fontSize: 11, textTransform: "uppercase", letterSpacing: "0.1em" }}>ДДС</div>
          {field("Регистриран по ДДС",
            <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
              <input type="checkbox" checked={s.vat_registered} onChange={(e) => set("vat_registered", e.target.checked)} />
              <span style={{ color: "rgba(255,255,255,0.7)", fontSize: 12 }}>{s.vat_registered ? "Да" : "Не"}</span>
            </label>
          )}
          {s.vat_registered && field("Дата на регистрация",
            <input type="date" value={s.vat_registration_date ?? ""} onChange={(e) => set("vat_registration_date", e.target.value || null)}
              style={{ ...inpStyle, colorScheme: "dark" }} />
          )}
          {numField("ДДС %", "vat_rate", "20")}
        </div>

        {/* Taxes */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ color: "rgba(255,255,255,0.5)", fontSize: 11, textTransform: "uppercase", letterSpacing: "0.1em" }}>Данъци</div>
          {numField("Корпоративен данък %", "corporate_tax_rate", "10")}
          {numField("Данък дивидент %", "dividend_tax_rate", "5")}
        </div>

        {/* Parcels + payments (Econt has no per-parcel price in our data; Stripe is read from the API, these are the fallback) */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ color: "rgba(255,255,255,0.5)", fontSize: 11, textTransform: "uppercase", letterSpacing: "0.1em" }}>Пратки и плащания</div>
          {numField("Еконт: средно € на пратка", "econt_cost_per_parcel", "—")}
          {numField("Еконт: такса наложен платеж %", "econt_cod_fee_percent", "—")}
          {numField("Върната пратка: € до и обратно", "return_cost_per_parcel", "10")}
          {numField("Stripe % (резерва)", "stripe_fee_percent", "—")}
          {numField("Stripe € на плащане (резерва)", "stripe_fee_fixed", "—")}
        </div>

        {/* COGS defaults per category */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ color: "rgba(255,255,255,0.5)", fontSize: 11, textTransform: "uppercase", letterSpacing: "0.1em" }}>Доставна цена (default) €</div>
          {numField("Часовници", "default_cost_watches", "10")}
          {numField("Бижута", "default_cost_jewellery", "3")}
          {numField("Картхолдъри", "default_cost_cardholders", "6")}
          {numField("Портфейли", "default_cost_wallets", "—")}
          {numField("Чанти", "default_cost_bags", "—")}
        </div>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <button onClick={save} disabled={busy}
          style={{ padding: "8px 20px", background: "#0F6E56", borderRadius: 8, color: "#fff", fontSize: 13, border: "none", cursor: busy ? "default" : "pointer", opacity: busy ? 0.6 : 1 }}>
          {busy ? "Запазвам…" : "Запази"}
        </button>
        {msg && <span style={{ fontSize: 12, color: msg.startsWith("✓") ? "#4ADE80" : "#F87171" }}>{msg}</span>}
      </div>
      <div style={{ color: "rgba(255,255,255,0.3)", fontSize: 11 }}>Промените влизат в сила при следващото зареждане на страницата.</div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

function PeriodCard({ label, p, roEur }: { label: string; p: RevenuePeriod; roEur?: number }) {
  return (
    <div style={{ background: "rgba(255,255,255,0.04)", borderRadius: 10, padding: "12px 14px" }}>
      <div style={{ color: "rgba(255,255,255,0.4)", fontSize: 10, textTransform: "uppercase", letterSpacing: "0.08em" }}>{label}</div>
      <div style={{ color: "#FAC775", fontSize: 20, fontWeight: 500, marginTop: 3 }}>{eur0(p.revenue)}</div>
      <div style={{ color: "rgba(255,255,255,0.45)", fontSize: 11 }}>{p.count} {p.count === 1 ? "пратка" : "пратки"} · {eur0(p.collected)} събрано</div>
      {roEur !== undefined && roEur > 0 && <div style={{ color: "rgba(255,255,255,0.4)", fontSize: 11 }}>в т.ч. 🇷🇴 Румъния ≈ {eur0(roEur)}</div>}
    </div>
  );
}

function ProfitCard({ label, revenue, spend, source, ifShipped, since }: { label: string; revenue: number; spend: number; source: SpendSource; ifShipped?: number; since?: string | null }) {
  const profit = revenue - spend;
  const roas = spend > 0 ? revenue / spend : null;
  const dm = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
  return (
    <div style={{ background: "rgba(255,255,255,0.04)", borderRadius: 10, padding: "12px 14px" }}>
      <div style={{ color: "rgba(255,255,255,0.4)", fontSize: 10, textTransform: "uppercase", letterSpacing: "0.08em" }}>{label}</div>
      <div style={{ color: profit >= 0 ? "#7DD3A8" : "#F09595", fontSize: 22, fontWeight: 500, marginTop: 3 }}>{profit < 0 ? "−" : ""}{eur0(Math.abs(profit))}</div>
      <div style={{ color: "rgba(255,255,255,0.55)", fontSize: 12, lineHeight: 1.6 }}>
        <span style={{ color: "#FAC775" }}>{eur0(revenue)}</span> оборот − <span style={{ color: "#F0B37E" }}>{eur0(spend)}</span> реклама
        {roas !== null && <> · ROAS <b style={{ color: "#fff" }}>{roas.toFixed(2)}</b></>}
      </div>
      {ifShipped !== undefined && ifShipped > revenue && (
        <div style={{ color: "rgba(133,183,235,0.9)", fontSize: 11 }}>ако се доставят и изпратените: {eur0(ifShipped - spend)}</div>
      )}
      <div style={{ color: "rgba(255,255,255,0.35)", fontSize: 11 }}>
        {since && <>от {dm(since)} · </>}Meta {source.metaDays} дни{source.manualDays > 0 && <> · ръчно {source.manualDays} дни</>}
        {source.noDataDays > 0 && <span style={{ color: "rgba(252,211,77,0.8)" }}> · {source.noDataDays} дни без данни</span>}
      </div>
    </div>
  );
}
