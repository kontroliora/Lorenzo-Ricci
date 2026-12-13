"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { PeriodRevenue, Totals, PeriodKey, Profit } from "@/lib/revenue-period";
import { fmtNum, fmtEur0, fmtEur2 } from "@/lib/num-format";

// Оборот по период (owner, 01.12.2026): period buttons + month dropdown + от–до, the period's figures against the previous equal
// period, ROAS for the same period, a by-day (by-week over 90 days) chart and the by-month table. All by the ORDER date (Sofia).

const BASE = "/lr-panel-v8m3q/revenue";
const eur0 = fmtEur0;
const eur2 = fmtEur2;
const pct1 = (n: number) => (Math.round(n * 10) / 10).toLocaleString("bg-BG") + "%";
const refusedPct = (t: Totals) => (t.ordered > 0 ? (t.refused / t.ordered) * 100 : 0);

const BUTTONS: [PeriodKey, string][] = [
  ["today", "Днес"], ["yesterday", "Вчера"], ["7d", "Последни 7 дни"], ["30d", "Последни 30 дни"],
  ["this_month", "Този месец"], ["last_month", "Миналия месец"], ["this_year", "Тази година"],
];

const box: React.CSSProperties = { background: "rgba(255,255,255,0.03)", border: "0.5px solid rgba(255,255,255,0.1)", borderRadius: 10, padding: "13px 16px" };
const cap: React.CSSProperties = { color: "rgba(255,255,255,0.4)", fontSize: 10, letterSpacing: "0.14em", textTransform: "uppercase" };

/** Change vs the previous period, coloured: green = good. `lowerIsBetter` for the refused share. `points` = show a difference in
 *  percentage points (for a figure that is itself a %). */
function Delta({ cur, prev, lowerIsBetter, points }: { cur: number; prev: number; lowerIsBetter?: boolean; points?: boolean }) {
  if (points) {
    const d = cur - prev;
    if (Math.abs(d) < 0.05) return <span style={{ color: "rgba(255,255,255,0.4)" }}>±0 пр.п.</span>;
    const good = lowerIsBetter ? d < 0 : d > 0;
    return <span style={{ color: good ? "#4ADE80" : "#F87171" }}>{d > 0 ? "▲ +" : "▼ "}{(Math.round(d * 10) / 10).toLocaleString("bg-BG")} пр.п.</span>;
  }
  if (!prev) return <span style={{ color: "rgba(255,255,255,0.35)" }}>{cur ? "няма данни за сравнение" : "—"}</span>;
  const d = ((cur - prev) / Math.abs(prev)) * 100;
  if (Math.abs(d) < 0.5) return <span style={{ color: "rgba(255,255,255,0.4)" }}>±0%</span>;
  const good = lowerIsBetter ? d < 0 : d > 0;
  return <span style={{ color: good ? "#4ADE80" : "#F87171" }}>{d > 0 ? "▲ +" : "▼ "}{Math.round(d).toLocaleString("bg-BG")}%</span>;
}

function Stat({ label, value, sub, delta, prevText, accent }: { label: string; value: string; sub?: React.ReactNode; delta: React.ReactNode; prevText: string; accent?: string }) {
  return (
    <div style={{ background: "rgba(255,255,255,0.04)", borderRadius: 10, padding: "12px 14px", minWidth: 0 }}>
      <div style={{ color: "rgba(255,255,255,0.45)", fontSize: 10, textTransform: "uppercase", letterSpacing: "0.08em" }}>{label}</div>
      <div style={{ color: accent ?? "#fff", fontSize: 22, fontWeight: 500, marginTop: 3, fontVariantNumeric: "tabular-nums" }}>{value}</div>
      {sub && <div style={{ color: "rgba(255,255,255,0.45)", fontSize: 11 }}>{sub}</div>}
      <div style={{ fontSize: 12, marginTop: 4 }}>{delta} <span style={{ color: "rgba(255,255,255,0.3)", fontSize: 11 }}>vs {prevText}</span></div>
    </div>
  );
}

export function PeriodRevenueBlock({ data, monthOptions }: { data: PeriodRevenue; monthOptions: { month: string; label: string }[] }) {
  const router = useRouter();
  const { period: p, cur, prev, months, chart, spend } = data;
  const [from, setFrom] = useState(p.from);
  const [to, setTo] = useState(p.to);
  const [showCustom, setShowCustom] = useState(p.key === "custom");
  const prevText = p.prevLabel;
  const roas = (rev: number, s: number | null) => (s && s > 0 ? rev / s : null);
  const roasCur = roas(cur.collected, spend.cur), roasPrev = roas(prev.collected, spend.prev);
  const roasGross = roas(cur.ordered, spend.cur);

  const btn = (active: boolean): React.CSSProperties => ({
    padding: "7px 12px", borderRadius: 8, fontSize: 12, whiteSpace: "nowrap", cursor: "pointer",
    background: active ? "rgba(250,199,117,0.18)" : "rgba(255,255,255,0.05)",
    border: `0.5px solid ${active ? "rgba(250,199,117,0.55)" : "rgba(255,255,255,0.12)"}`,
    color: active ? "#FAC775" : "rgba(255,255,255,0.75)",
  });
  const activeMonth = p.key === "month" ? p.month ?? "" : "";

  const dmy = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
  const span = p.from === p.to ? dmy(p.from) : `${dmy(p.from)} – ${dmy(p.to)}`;

  return (
    <section className="max-w-5xl mx-auto px-4 sm:px-6 pt-6 flex flex-col gap-4">
      {/* Period picker */}
      <div style={{ ...box, display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
          {BUTTONS.map(([k, label]) => (
            <Link key={k} href={k === "this_month" ? BASE : `${BASE}?p=${k}`} scroll={false} style={btn(p.key === k)}>{label}</Link>
          ))}
          <button type="button" onClick={() => setShowCustom((v) => !v)} style={btn(p.key === "custom" || showCustom)}>Избери период</button>
          <select
            aria-label="Месец"
            value={activeMonth}
            onChange={(e) => e.target.value && router.push(`${BASE}?p=month&m=${e.target.value}`, { scroll: false })}
            style={{ ...btn(!!activeMonth), colorScheme: "dark", appearance: "auto", paddingRight: 8 }}
          >
            <option value="">Месец…</option>
            {monthOptions.map((m) => <option key={m.month} value={m.month}>{m.label}</option>)}
          </select>
        </div>
        {showCustom && (
          <form
            onSubmit={(e) => { e.preventDefault(); if (from && to) router.push(`${BASE}?p=custom&from=${from}&to=${to}`, { scroll: false }); }}
            style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", fontSize: 12, color: "rgba(255,255,255,0.6)" }}
          >
            от <input type="date" value={from} max={data.today} onChange={(e) => setFrom(e.target.value)} style={{ ...btn(false), colorScheme: "dark" }} />
            до <input type="date" value={to} max={data.today} onChange={(e) => setTo(e.target.value)} style={{ ...btn(false), colorScheme: "dark" }} />
            <button type="submit" style={{ ...btn(true), background: "#0F6E56", color: "#fff", border: "none" }}>Покажи</button>
          </form>
        )}
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "4px 12px" }}>
          <span style={{ color: "#fff", fontSize: 18, fontWeight: 500 }}>Период: <span style={{ color: "#FAC775" }}>{p.label}</span></span>
          <span style={{ color: "rgba(255,255,255,0.45)", fontSize: 12 }}>{span} · българско време · сравнение с {prevText}</span>
        </div>
      </div>

      {/* Figures */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 10 }}>
        <Stat label="Поръчан оборот" value={eur0(cur.ordered)} accent="#FAC775"
          sub={<>всички поръчки, вкл. доставка {eur0(cur.shipping)}</>}
          delta={<Delta cur={cur.ordered} prev={prev.ordered} />} prevText={eur0(prev.ordered)} />
        <Stat label="Влезли пари" value={eur0(cur.collected)} accent="#7DD3A8"
          sub={<>наложен платеж от Еконт {eur0(cur.collectedCod)} · карти {eur0(cur.collectedCard)}{cur.complaints > 0 && <> · −{eur0(cur.complaints)} рекламации</>}
            {cur.estimatedCount > 0 && <><br /><span style={{ color: "#FAC775" }}>от тях {eur0(cur.estimated)} ({cur.estimatedCount} пратки) още без данни от Еконт – по дата на доставка</span></>}</>}
          delta={<Delta cur={cur.collected} prev={prev.collected} />} prevText={eur0(prev.collected)} />
        <Stat label="При Еконт, още неизплатени" value={eur0(cur.atEcont)} accent="#85B7EB"
          sub={<>взети от клиента през периода, Еконт още не ги е превел</>}
          delta={<span style={{ color: "rgba(255,255,255,0.35)" }}>{cur.open > 0 ? <>в път / непотвърдени: {eur0(cur.open)} ({cur.openCount})</> : "—"}</span>} prevText={eur0(prev.atEcont)} />
        <Stat label="Отказан / върнат" value={`${eur0(cur.refused)} · ${pct1(refusedPct(cur))}`} accent="#F09595"
          sub={<>{cur.refusedCount} {cur.refusedCount === 1 ? "поръчка" : "поръчки"} отказани или непотърсени</>}
          delta={<Delta cur={refusedPct(cur)} prev={refusedPct(prev)} lowerIsBetter points />} prevText={pct1(refusedPct(prev))} />
        <Stat label="Брой поръчки" value={fmtNum(cur.count)}
          delta={<Delta cur={cur.count} prev={prev.count} />} prevText={String(prev.count)} />
        <Stat label="Среден размер на поръчката" value={eur2(cur.avg)}
          delta={<Delta cur={cur.avg} prev={prev.avg} />} prevText={eur2(prev.avg)} />
        <Stat label="Реклама · ROAS" value={spend.cur == null ? "—" : `${eur0(spend.cur)}${roasCur != null ? ` · ${roasCur.toFixed(2)}` : ""}`}
          sub={<>ROAS = влезли пари ÷ реклама{roasGross != null && <> · по поръчан {roasGross.toFixed(2)}</>}</>}
          delta={roasCur != null && roasPrev != null ? <Delta cur={roasCur} prev={roasPrev} /> : <span style={{ color: "rgba(255,255,255,0.35)" }}>—</span>}
          prevText={roasPrev != null ? roasPrev.toFixed(2) : prevText} />
      </div>

      <ProfitBox p={data.profit} synced={data.econtSynced} label={p.label} />

      <Chart data={data} />

      {/* By month */}
      <div style={box}>
        <div style={{ ...cap, marginBottom: 10 }}>По месеци · поръчан/отказан по датата на поръчката, влезли пари по датата на плащането</div>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, fontVariantNumeric: "tabular-nums", minWidth: 520 }}>
            <thead>
              <tr style={{ color: "rgba(255,255,255,0.45)", fontSize: 11, textAlign: "right" }}>
                {["Месец", "Поръчан", "Влезли пари", "Отказан %", "Поръчки", "Среден размер"].map((h, i) => (
                  <th key={h} style={{ padding: "6px 8px", fontWeight: 400, textAlign: i === 0 ? "left" : "right", borderBottom: "0.5px solid rgba(255,255,255,0.1)" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {months.map((m) => {
                const on = p.month === m.month;
                return (
                  <tr key={m.month} style={{ background: on ? "rgba(250,199,117,0.08)" : undefined, cursor: "pointer" }}
                    onClick={() => router.push(`${BASE}?p=month&m=${m.month}`, { scroll: false })}>
                    <td style={{ padding: "7px 8px", color: on ? "#FAC775" : "#fff", borderBottom: "0.5px solid rgba(255,255,255,0.05)" }}>{m.label}</td>
                    <td style={td}>{eur0(m.ordered)}</td>
                    <td style={{ ...td, color: "#7DD3A8" }}>{eur0(m.collected)}</td>
                    <td style={{ ...td, color: "#F09595" }}>{pct1(refusedPct(m))}</td>
                    <td style={td}>{m.count}</td>
                    <td style={td}>{eur2(m.avg)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div style={{ color: "rgba(255,255,255,0.35)", fontSize: 11, marginTop: 8, lineHeight: 1.55 }}>
          <b style={{ color: "rgba(255,255,255,0.55)" }}>Влезли пари</b> = реално получените пари в периода, по деня, в който са дошли: наложеният платеж по деня, в който Еконт ни го е изплатил (сумата, която клиентът е платил), картите по деня на плащането, минус върнатите пари по рекламации.
          Карта, после отказана/върната, не се брои (парите са върнати). Поръчан, отказан, брой и среден размер са по <b style={{ color: "rgba(255,255,255,0.55)" }}>датата на поръчката</b> (00:00–23:59 българско време).
          Фалшивите/тестовите и неплатените опити с карта не се броят. Румъния в € по курса.
          Блоковете по-долу са по <b style={{ color: "rgba(255,255,255,0.55)" }}>датата на доставяне</b> и не следват този филтър.
        </div>
      </div>
    </section>
  );
}

const td: React.CSSProperties = { padding: "7px 8px", textAlign: "right", color: "rgba(255,255,255,0.8)", borderBottom: "0.5px solid rgba(255,255,255,0.05)" };

function Chart({ data }: { data: PeriodRevenue }) {
  const pts = data.chart.points;
  const max = Math.max(1, ...pts.map((x) => x.ordered));
  const W = 900, H = 180, padB = 22, gap = pts.length > 60 ? 1 : 2;
  const bw = Math.max(1, W / Math.max(1, pts.length) - gap);
  const every = Math.max(1, Math.ceil(pts.length / 12));
  const nice = (() => { const e = 10 ** Math.floor(Math.log10(max)); return Math.ceil(max / e) * e; })();
  return (
    <div style={box}>
      <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
        <span style={cap}>Оборот по {data.chart.weekly ? "седмици" : "дни"}</span>
        <span style={{ fontSize: 11, color: "rgba(255,255,255,0.5)" }}>
          <span style={{ color: "#FAC775" }}>■</span> поръчан &nbsp; <span style={{ color: "#7DD3A8" }}>■</span> събран
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: "block", height: "auto" }} role="img" aria-label="Оборот по дни">
        {[0.5, 1].map((f) => (
          <line key={f} x1={0} x2={W} y1={(H - padB) * (1 - f)} y2={(H - padB) * (1 - f)} stroke="rgba(255,255,255,0.07)" />
        ))}
        {pts.map((x, i) => {
          const xo = i * (bw + gap);
          const ho = ((H - padB) * x.ordered) / nice;
          const hc = ((H - padB) * x.collected) / nice;
          return (
            <g key={x.day}>
              <title>{`${x.label}: поръчан ${eur0(x.ordered)} · събран ${eur0(x.collected)} · ${x.count} поръчки`}</title>
              <rect x={xo} y={H - padB - ho} width={bw} height={ho} fill="rgba(250,199,117,0.55)" rx={1} />
              <rect x={xo + bw * 0.2} y={H - padB - hc} width={bw * 0.6} height={hc} fill="#7DD3A8" rx={1} />
              {i % every === 0 && <text x={xo + bw / 2} y={H - 6} fill="rgba(255,255,255,0.4)" fontSize={10} textAnchor="middle">{x.label.replace("седм. от ", "")}</text>}
            </g>
          );
        })}
      </svg>
      <div style={{ fontSize: 11, color: "rgba(255,255,255,0.35)", marginTop: 4 }}>Горна линия ≈ {eur0(nice)}{data.chart.weekly ? " на седмица" : " на ден"} · задръж мишката върху стълбче за точните суми.</div>
    </div>
  );
}

function ProfitBox({ p, synced, label }: { p: Profit; synced: boolean; label: string }) {
  const line = (name: React.ReactNode, v: number | null, note?: React.ReactNode, strong?: boolean, color?: string) => (
    <tr>
      <td style={{ padding: "5px 8px", color: strong ? "#fff" : "rgba(255,255,255,0.75)", fontWeight: strong ? 500 : 400, borderBottom: "0.5px solid rgba(255,255,255,0.05)" }}>
        {name}{note && <div style={{ color: "rgba(255,255,255,0.38)", fontSize: 11 }}>{note}</div>}
      </td>
      <td style={{ ...td, color: color ?? (strong ? "#fff" : "rgba(255,255,255,0.8)"), fontWeight: strong ? 500 : 400, verticalAlign: "top" }}>{v == null ? "няма данни" : eur2(v)}</td>
    </tr>
  );
  const minus = (n: number | null) => (n == null ? null : -n);
  return (
    <div style={box}>
      <div style={{ ...cap, marginBottom: 10 }}>Печалба · {label} · от реално влезлите пари</div>
      {!synced && (
        <div style={{ background: "rgba(250,199,117,0.08)", border: "0.5px solid rgba(250,199,117,0.35)", borderRadius: 8, padding: "8px 12px", fontSize: 12, color: "rgba(255,255,255,0.75)", marginBottom: 10, lineHeight: 1.5 }}>
          Още няма данни от Еконт (таблицата econt_money е празна или не е създадена). Наложеният платеж е по дата на доставка, а разходите за Еконт – по старата оценка за върнати пратки. Щом синхронизацията мине, числата стават реалните от Еконт.
        </div>
      )}
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, fontVariantNumeric: "tabular-nums" }}>
        <tbody>
          {line("Влезли пари", p.income, null, true, "#7DD3A8")}
          {line(`ДДС ${p.rates.vat}% за внасяне`, minus(p.vat), p.rates.vatRegistered ? <>ДДС в продажбите {eur2(p.vatOut)}{p.vatIn > 0 && <> − ДДС в таксите на Еконт {eur2(p.vatIn)}</>}</> : "не сме регистрирани по ДДС")}
          {line("Себестойност на стоката", minus(p.cogs), <>на поръчките, чиито пари са влезли в периода{p.cogsMissing > 0 && <span style={{ color: "#F09595" }}> · {p.cogsMissing} бр. без себестойност (броят се 0 €) – попълни в Инвентар</span>}</>)}
          {line("Реклама (Meta)", minus(p.ads), "както в таба ROAS")}
          {line("Еконт – реални такси", minus(p.econt), p.econt == null ? "няма данни от Еконт" : <>{p.econtWaybills} товарителници, изпратени в периода{p.econtReturns > 0 && <>, от тях {p.econtReturns} за връщане</>}{p.rates.vatRegistered && " · без ДДС (ДДС-то се приспада)"}{p.econtUnknown > 0 && <span style={{ color: "#FAC775" }}> · {p.econtUnknown} още без цена</span>}</>)}
          {p.returnsEstimate > 0 && line("Върнати пратки (оценка)", -p.returnsEstimate, "отказани пратки, за които Еконт още не е дал цена – по сумата от Настройки")}
          {line("Stripe такси", minus(p.stripe), p.stripeMissing > 0 ? <span style={{ color: "#FAC775" }}>{p.stripeMissing} плащания без такса (Stripe не се чете)</span> : "реалните такси от Stripe")}
          {line("Печалба преди данъци", p.beforeTax, null, true)}
          {line(`Данък печалба ${p.rates.corp}%`, minus(p.corpTax))}
          {line("Печалба след данък", p.afterTax, null, true)}
          {line(`Данък дивидент ${p.rates.div}%`, minus(p.dividendTax))}
          {line("Остават за теб", p.toOwner, null, true, p.toOwner >= 0 ? "#4ADE80" : "#F87171")}
        </tbody>
      </table>
      <div style={{ color: "rgba(255,255,255,0.35)", fontSize: 11, marginTop: 8, lineHeight: 1.55 }}>
        Данъкът печалба е годишен – тук е сметнат само за периода, за ориентир. Разходи извън сайта (наем, заплати, счетоводство, стока, купена но непродадена) не са включени.
      </div>
    </div>
  );
}
