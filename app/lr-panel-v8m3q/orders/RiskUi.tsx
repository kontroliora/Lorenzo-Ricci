"use client";
// Некоректни клиенти (27.11.2026): the red row, the НЕКОРЕКТЕН / ВНИМАНИЕ badge, the "НЕКОРЕКТЕН КЛИЕНТ" band with the full history,
// the manual mark, "Провери отново" and "Докладвай в Nekorekten" (with a confirm dialog that shows exactly what is sent).
import { useEffect, useState, useTransition, type CSSProperties } from "react";
import type { AdminOrder } from "@/lib/orders";
import { isReturn } from "@/lib/order-status";
import { whoName } from "@/lib/admin-names";
import {
  riskLevel, riskReason, externalLine, internalReason, incidentWord, bgDate, externalVerdict, type CustomerRisk, type RiskLevel,
} from "@/lib/customer-risk-shared";
import { recheckExternal, setCustomerFlag, previewNekorektenReport, sendNekorektenReport, nekorektenReports, type ReportPreview, type NekReport } from "./risk-actions";

export const RISK_RED = "#E24B4A";

/** The whole card/row: light red background + red border on the left (bad), orange left border (warn). Merged over the card's own style. */
export function riskCardStyle(level: RiskLevel): CSSProperties {
  if (level === "bad") return { background: "rgba(226,75,74,0.16)", borderLeft: `5px solid ${RISK_RED}`, boxShadow: "inset 0 0 0 1px rgba(240,149,149,0.35)" };
  if (level === "warn") return { background: "rgba(226,75,74,0.09)", borderLeft: `5px solid ${RISK_RED}` };   // reports in Nekorekten: red too (owner 07.12.2026)
  return {};
}

/**
 * Badges next to the name: the red НЕКОРЕКТЕН (our returned parcels / marked by hand) and the Nekorekten.com pill - green
 * "✓ Nekorekten: чист" when it was checked and has nothing, red "⛔ Nekorekten: N сигнала" when it has reports (owner 07.12.2026).
 * Nothing before the first check.
 */
export function RiskBadge({ risk, open = false, onToggle }: { risk?: CustomerRisk | null; open?: boolean; onToggle?: () => void }) {
  const level = riskLevel(risk);
  const v = externalVerdict(risk);
  const n = v?.n ?? 0;
  // owner 08.12.2026: 0 signals = nothing at all; 1+ = only a yellow "N сигнала", the details and the buttons on a tap
  if (!risk || (level !== "bad" && n < 1)) return null;
  const bad = level === "bad";
  return (
    <div data-risk={level ?? "clean"} style={{ marginTop: 6 }}>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
        {bad && <span style={{ display: "inline-block", background: RISK_RED, color: "#fff", fontWeight: 800, fontSize: 11, letterSpacing: "0.1em", padding: "3px 10px", borderRadius: 6 }}>НЕКОРЕКТЕН</span>}
        {n >= 1 && (
          <button type="button" data-testid="nekorekten-pill" data-verdict={v?.kind} data-reports={n} onClick={onToggle} aria-expanded={open}
            title="Сигнали в Nekorekten.com: натисни за подробности"
            style={{ display: "inline-block", fontWeight: 700, fontSize: 11, padding: "3px 10px", borderRadius: 6, background: "#F5C542", color: "#1a1300", border: "none", cursor: onToggle ? "pointer" : "default" }}>
            {n === 1 ? "1 сигнал" : `${n} сигнала`}{onToggle && !bad ? (open ? " ▴" : " ▾") : ""}
          </button>
        )}
      </div>
      {bad && <div style={{ color: "#F7B4B4", fontSize: 11.5, marginTop: 4 }}>{riskReason(risk)}</div>}
    </div>
  );
}

const btn = (color: string): CSSProperties => ({ background: "transparent", border: `0.5px solid ${color}`, color, fontSize: 11.5, padding: "5px 11px", borderRadius: 7, cursor: "pointer" });

/**
 * The detail part on the order card. Bad -> the red band with the full history (links to the old orders) + external reports.
 * Otherwise a quiet line with the external check. Always: "Провери отново" and the manual mark; "Докладвай" on a returned parcel.
 */
export function RiskPanel({
  order, risk, role, extConfigured, onFocusOrder, onNotice, open = false,
}: {
  order: AdminOrder; risk?: CustomerRisk | null; role?: string; extConfigured: boolean;
  onFocusOrder?: (ref: string) => void; onNotice?: (msg: string) => void;
  /** the "N сигнала" pill was tapped (owner 08.12.2026): the details + buttons; НЕКОРЕКТЕН (bad) always shows its band */
  open?: boolean;
}) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState("");
  const [flagOpen, setFlagOpen] = useState(false);
  const [flagNote, setFlagNote] = useState("");
  const [report, setReport] = useState<ReportPreview | null>(null);
  const [reloadKey, setReloadKey] = useState(0);   // "Провери отново" -> the list is read again
  const level = riskLevel(risk);
  if (!order.phone || (level !== "bad" && !open)) return null;
  const ext = externalLine(risk, extConfigured);
  // Коко / Деивид see the Nekorekten line only when it is a real result: no "не е настроена (… API_KEY)", no "недостъпна", no
  // technical error in the ⓘ - those are for the owner (02.12.2026).
  const extShown = role === "owner" || (extConfigured && !ext.down);
  const extTitle = role === "owner" ? ext.title : undefined;
  const flagged = !!risk?.manual?.flagged;
  const canReport = role === "owner" && isReturn(order.status);

  const recheck = () => start(async () => {
    setMsg("");
    const r = await recheckExternal(order.id);
    setMsg(r.message);
    setReloadKey((k) => k + 1);
  });
  const saveFlag = () => start(async () => {
    const err = await setCustomerFlag(order.id, !flagged, flagNote);
    if (err) { setMsg(err); if (/^Записът/.test(err)) onNotice?.(err); return; }
    setFlagOpen(false); setFlagNote(""); setMsg(flagged ? "Маркировката е премахната." : "Клиентът е маркиран като некоректен.");
  });
  const openReport = () => start(async () => { setMsg(""); setReport(await previewNekorektenReport(order.id)); });

  const controls = (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 8 }}>
      {extConfigured && <button disabled={pending} onClick={recheck} style={btn("rgba(255,255,255,0.55)")}>{pending ? "…" : "Провери отново"}</button>}
      <button disabled={pending} onClick={() => { setFlagOpen((v) => !v); setMsg(""); }} style={btn(flagged ? "#97C459" : "#F09595")}>
        {flagged ? "Премахни маркировката" : "Маркирай като некоректен"}
      </button>
      {canReport && extConfigured && <button disabled={pending} onClick={openReport} style={{ ...btn("#fff"), background: RISK_RED, border: "none", fontWeight: 600 }}>Докладвай в Nekorekten</button>}
    </div>
  );

  return (
    <div style={{ marginTop: 12 }}>
      {level === "bad" && risk ? (
        <div data-testid="risk-band" style={{ background: "rgba(226,75,74,0.22)", border: `1px solid ${RISK_RED}`, borderRadius: 10, padding: "10px 12px" }}>
          <div style={{ color: "#fff", fontWeight: 800, letterSpacing: "0.08em", fontSize: 13 }}>⛔ НЕКОРЕКТЕН КЛИЕНТ</div>
          <div style={{ color: "#F7D0D0", fontSize: 12, marginTop: 6, lineHeight: 1.6 }}>
            {internalReason(risk) && <div>Наши пратки: {internalReason(risk)} · успешни поръчки: {risk.completed}</div>}
            {risk.incidents.map((i) => (
              <div key={i.id}>
                · {bgDate(i.at)} — {incidentWord(i.kind)}{i.site === "chronobg" ? " (CHRONOBG)" : ""} —{" "}
                {i.id === order.id ? <span style={{ color: "#fff" }}>{i.ref ?? `#${i.id}`} (тази)</span> : (
                  <button onClick={() => i.ref && onFocusOrder?.(i.ref)} style={{ background: "none", border: "none", padding: 0, color: "#fff", textDecoration: "underline", cursor: "pointer", fontSize: 12, fontFamily: "monospace" }}>{i.ref ?? `#${i.id}`}</button>
                )}
              </div>
            ))}
            {risk.manual?.flagged && <div>Ръчно маркиран{risk.manual.by ? ` от ${whoName(risk.manual.by)}` : ""}{risk.manual.at ? `, ${bgDate(risk.manual.at)}` : ""}: „{risk.manual.note}“</div>}
            {extShown && <div title={extTitle} style={{ color: ext.down ? "#FAC775" : "#F7D0D0", cursor: extTitle ? "help" : undefined }}>{ext.text}{extTitle ? " ⓘ" : ""}</div>}
          </div>
          {controls}
        </div>
      ) : (
        <div style={{ borderTop: "0.5px solid rgba(255,255,255,0.08)", paddingTop: 8 }}>
          <div title={extTitle} style={{ color: level === "warn" ? "#F7B4B4" : ext.down ? "#FAC775" : "rgba(255,255,255,0.45)", fontSize: 11.5, cursor: extTitle ? "help" : undefined }}>
            {extShown ? ext.text : ""}{extShown && extTitle ? " ⓘ" : ""}{level === "warn" ? `${extShown ? " — " : ""}нямаме наши непотърсени/отказани пратки` : ""}
            {risk?.manual && !risk.manual.flagged ? ` · маркировката е премахната (${whoName(risk.manual.by)}): „${risk.manual.note}“` : ""}
          </div>
          {controls}
        </div>
      )}
      {(externalVerdict(risk)?.n ?? 0) > 0 && extShown && <NekReportsList orderId={order.id} reloadKey={reloadKey} />}
      {flagOpen && (
        <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
          <input value={flagNote} onChange={(e) => setFlagNote(e.target.value)} placeholder={flagged ? "Защо премахвате маркировката?" : "Бележка: защо е некоректен?"} maxLength={500}
            style={{ flex: 1, minWidth: 200, background: "rgba(0,0,0,0.3)", border: "0.5px solid rgba(255,255,255,0.18)", borderRadius: 8, color: "#fff", fontSize: 13, padding: "8px 10px" }} />
          <button disabled={pending || !flagNote.trim()} onClick={saveFlag} style={{ ...btn("#fff"), background: flagged ? "#3B6D11" : RISK_RED, border: "none" }}>{flagged ? "Премахни" : "Маркирай"}</button>
        </div>
      )}
      {msg && <div role="status" style={{ color: "#FAC775", fontSize: 11.5, marginTop: 6 }}>{msg}</div>}
      {report && <ReportDialog orderId={order.id} preview={report} onClose={(m) => { setReport(null); if (m) setMsg(m); }} />}
    </div>
  );
}

/** The confirm dialog: shows the exact JSON that goes to Nekorekten.com. Nothing is sent before "Изпрати доклада". */
function ReportDialog({ orderId, preview, onClose }: { orderId: number; preview: ReportPreview; onClose: (msg?: string) => void }) {
  const [text, setText] = useState(preview.ok ? preview.defaultText : "");
  const [withEmail, setWithEmail] = useState(false);
  const [pending, start] = useTransition();
  const [err, setErr] = useState("");
  const payload = preview.ok ? { ...preview.payload, text: text.trim(), ...(withEmail && preview.email ? { email: preview.email } : {}) } : null;

  const send = () => start(async () => {
    setErr("");
    const r = await sendNekorektenReport(orderId, text, withEmail);
    if (r.ok) onClose(r.message); else setErr(r.message);
  });

  return (
    <div role="dialog" aria-modal="true" style={{ position: "fixed", inset: 0, zIndex: 60, background: "rgba(0,0,0,0.65)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div style={{ background: "#141a33", border: "0.5px solid rgba(255,255,255,0.15)", borderRadius: 12, padding: 18, width: "100%", maxWidth: 520, maxHeight: "90vh", overflowY: "auto" }}>
        <div style={{ color: "#fff", fontWeight: 600, fontSize: 15 }}>Докладвай в Nekorekten.com</div>
        {!preview.ok ? (
          <p style={{ color: "#F09595", fontSize: 13, marginTop: 10 }}>{preview.message}</p>
        ) : (
          <>
            {preview.alreadySent && <p style={{ color: "#FAC775", fontSize: 12.5, marginTop: 8 }}>Тази пратка вече е докладвана на {preview.alreadySent}. Нов доклад няма да бъде изпратен.</p>}
            <p style={{ color: "rgba(255,255,255,0.6)", fontSize: 12, marginTop: 8 }}>Ще бъдат изпратени ТОЧНО тези данни (публичен сигнал в Nekorekten.com):</p>
            <label style={{ display: "block", color: "rgba(255,255,255,0.7)", fontSize: 12, marginTop: 10 }}>Описание (text)</label>
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} maxLength={2000}
              style={{ width: "100%", background: "rgba(0,0,0,0.3)", border: "0.5px solid rgba(255,255,255,0.18)", borderRadius: 8, color: "#fff", fontSize: 13, padding: "8px 10px", marginTop: 4 }} />
            {preview.email && (
              <label style={{ display: "flex", gap: 8, alignItems: "center", color: "rgba(255,255,255,0.7)", fontSize: 12, marginTop: 8 }}>
                <input type="checkbox" checked={withEmail} onChange={(e) => setWithEmail(e.target.checked)} /> Изпрати и имейла на клиента
              </label>
            )}
            <pre data-testid="report-payload" style={{ background: "rgba(0,0,0,0.35)", color: "#CFE3F7", fontSize: 11.5, padding: 10, borderRadius: 8, marginTop: 10, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{JSON.stringify(payload, null, 2)}</pre>
          </>
        )}
        {err && <p style={{ color: "#F09595", fontSize: 12.5, marginTop: 8 }}>{err}</p>}
        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 14 }}>
          <button onClick={() => onClose()} disabled={pending} style={btn("rgba(255,255,255,0.6)")}>Отказ</button>
          {preview.ok && !preview.alreadySent && (
            <button onClick={send} disabled={pending || text.trim().length < 10} style={{ ...btn("#fff"), background: RISK_RED, border: "none", fontWeight: 600 }}>
              {pending ? "Изпращане…" : "Изпрати доклада"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

type Health = {
  proxy: string | null; keyConfigured: boolean;
  egress?: { ok: boolean; ip?: string | null; status?: number; error?: string; ms: number };
  nekorekten?: { ok: boolean; status?: number; label?: string; message?: string | null; error?: string; ms?: number };
};

/** "Тест връзка" (owner): the outgoing IP through the QuotaGuard proxy + one read-only call to Nekorekten.com. Sends no report. */
export function NekorektenHealthButton() {
  const [busy, setBusy] = useState(false);
  const [h, setH] = useState<Health | null>(null);
  const [err, setErr] = useState("");
  const run = async () => {
    setBusy(true); setErr("");
    try {
      const r = await fetch("/api/admin/nekorekten-health", { cache: "no-store" });
      if (!r.ok) throw new Error(r.status === 403 ? "Само за собственика." : `HTTP ${r.status}`);
      setH(await r.json());
    } catch (e) { setErr(e instanceof Error ? e.message : "Грешка"); setH(null); } finally { setBusy(false); }
  };
  const n = h?.nekorekten;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
      <button type="button" onClick={run} disabled={busy} data-testid="nekorekten-health"
        style={{ fontSize: 12, padding: "5px 12px", borderRadius: 999, border: "1px solid rgba(255,255,255,0.2)", color: "rgba(255,255,255,0.65)", background: "transparent", cursor: "pointer" }}>
        {busy ? "Nekorekten: проверявам…" : "Nekorekten: Тест връзка"}
      </button>
      {err && <span style={{ color: "#F09595", fontSize: 11.5 }}>{err}</span>}
      {h && (
        <span data-testid="nekorekten-health-result" style={{ fontSize: 11.5, color: "rgba(255,255,255,0.7)" }}>
          Изходящ IP: <b style={{ color: "#fff" }}>{h.egress?.ip ?? `— (${h.egress?.error ?? h.egress?.status})`}</b>
          {h.proxy ? ` през ${h.proxy}` : " (БЕЗ прокси)"} ·{" "}
          Nekorekten.com: <b style={{ color: n?.ok ? "#97C459" : "#F09595" }}>{n?.ok ? `${n.status} OK` : `${n?.status ? `HTTP ${n.status} · ` : ""}${n?.label ?? "недостъпна"}`}</b>
          {n?.ms != null ? ` (${n.ms} ms)` : ""}
        </span>
      )}
    </span>
  );
}

// ── The reports themselves (owner 09.12.2026): read from the cached answer of the last check (risk-actions.ts nekorektenReports), never
// a new request to Nekorekten; "Провери отново" refreshes the cache and this list. Their API gives no reason / type (categories
// always empty) and rarely the shop: what it gives is shown - date, the reporter's text, city, who reported (masked by them), photos.
export function NekReportsList({ orderId, reloadKey }: { orderId: number; reloadKey: number }) {
  const [state, setState] = useState<{ loading: boolean; message?: string; checkedAt?: string | null; reports: NekReport[] }>({ loading: true, reports: [] });
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    nekorektenReports(orderId)
      .then((r) => { if (live) setState({ loading: false, message: r.ok ? undefined : r.message, checkedAt: r.checkedAt, reports: r.reports }); })
      .catch(() => { if (live) setState({ loading: false, message: "Сигналите не се заредиха.", reports: [] }); });
    return () => { live = false; };
  }, [orderId, reloadKey]);
  const small: CSSProperties = { color: "rgba(255,255,255,0.5)", fontSize: 11 };
  return (
    <div data-testid="nekorekten-reports" style={{ marginTop: 10, border: "0.5px solid rgba(245,197,66,0.45)", borderRadius: 10, padding: "10px 12px", background: "rgba(245,197,66,0.06)" }}>
      <div style={{ color: "#F5C542", fontWeight: 700, fontSize: 12, letterSpacing: "0.04em" }}>
        Сигнали в Nekorekten.com{state.reports.length ? ` (${state.reports.length})` : ""}
        {state.checkedAt ? <span style={{ ...small, fontWeight: 400 }}> · проверено {bgDate(state.checkedAt)}</span> : null}
      </div>
      {state.loading && <div style={{ ...small, marginTop: 6 }}>зарежда се…</div>}
      {!state.loading && state.message && <div style={{ color: "#FAC775", fontSize: 12, marginTop: 6 }}>{state.message}</div>}
      {!state.loading && !state.message && !state.reports.length && <div style={{ ...small, marginTop: 6 }}>Няма записани подробности за сигналите — натисни „Провери отново“.</div>}
      {state.reports.map((r) => (
        <div key={r.id || r.at || r.text} style={{ marginTop: 10, paddingTop: 8, borderTop: "0.5px solid rgba(255,255,255,0.08)" }}>
          <div style={{ color: "#fff", fontSize: 12, fontWeight: 600 }}>
            {r.at ? bgDate(r.at) : "без дата"}
            {r.categories.length ? <span style={{ color: "#F5C542" }}> · {r.categories.join(", ")}</span> : null}
            {r.city ? <span style={{ fontWeight: 400, color: "rgba(255,255,255,0.65)" }}> · {r.city}</span> : null}
          </div>
          <div style={{ color: "rgba(255,255,255,0.9)", fontSize: 13, lineHeight: 1.5, marginTop: 4, whiteSpace: "pre-wrap" }}>{r.text ? `„${r.text}“` : "(без текст)"}</div>
          <div style={{ ...small, marginTop: 4, lineHeight: 1.6 }}>
            {r.by || r.byEmail ? <>Подал: {[r.by, r.byEmail].filter(Boolean).join(" · ")}</> : "Подал: —"}
            {r.shop ? <> · Магазин/профил: {r.shop}</> : null}
            {r.photos ? <> · снимки: {r.photos}</> : null}
            {r.views != null ? <> · прегледи: {r.views}</> : null}
            {r.matchedBy ? <> · съвпадение по {r.matchedBy}</> : null}
          </div>
          {(r.reportedName || r.reportedPhone || r.reportedEmail) && (
            <div style={small}>За: {[r.reportedName, r.reportedPhone, r.reportedEmail].filter(Boolean).join(" · ")}</div>
          )}
          {r.replies.map((t, i) => <div key={i} style={{ ...small, marginTop: 4, paddingLeft: 10, borderLeft: "2px solid rgba(255,255,255,0.15)" }}>Отговор: „{t}“</div>)}
        </div>
      ))}
    </div>
  );
}
