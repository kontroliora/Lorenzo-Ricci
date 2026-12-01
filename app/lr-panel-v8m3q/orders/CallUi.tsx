"use client";
// "📞 Звънни" (owner, 02.12.2026): a plain <a href="tel:+359…"> so the phone's dialer opens with the number filled in (iPhone and
// Android), plus "копирай" for the desktop. The dial time is kept ONLY in this browser (sessionStorage): call_attempts /
// last_attempt_at stay written by "Не вдига" alone (mark_no_answer), so the re-call timer is never disturbed. When the person
// comes back to the panel after dialling (visibilitychange), the card brings up its existing result buttons.
import { useEffect, useRef, useState } from "react";

export type PhoneInfo = { href: string; display: string; ok: boolean };

/**
 * Bulgarian numbers -> E.164 for the tel: link, readable national form for the text.
 *   0888123456 / 359888123456 / +359 888 12 34 56 / 00359 888… -> +359888123456, shown "0888 123 456".
 *   Romanian +40 7xx xxx xxx is kept as +40… . Anything else: digits and "+" only, ok = false (the card shows ⚠).
 */
export function toE164(raw: string | null | undefined): PhoneInfo {
  const cleaned = (raw ?? "").replace(/[^\d+]/g, "");
  let d = cleaned.replace(/^00/, "+");
  const plus = d.startsWith("+");
  d = d.replace(/\D/g, "");
  let nsn = "";                                     // Bulgarian national significant number (8 or 9 digits, no leading 0)
  if (d.startsWith("359") && (d.length === 11 || d.length === 12)) nsn = d.slice(3);
  else if (!plus && d.startsWith("0") && !d.startsWith("00") && (d.length === 9 || d.length === 10)) nsn = d.slice(1);
  else if (!plus && /^[2-9]\d{7,8}$/.test(d)) nsn = d;   // typed without the 0
  if (nsn && /^[2-9]/.test(nsn)) {
    const display = nsn.length === 9 ? `0${nsn.slice(0, 3)} ${nsn.slice(3, 6)} ${nsn.slice(6)}` : `0${nsn.slice(0, 1)} ${nsn.slice(1, 4)} ${nsn.slice(4)}`;
    return { href: `+359${nsn}`, display, ok: true };
  }
  if (d.startsWith("40") && d.length === 11) return { href: `+${d}`, display: `+40 ${d.slice(2, 5)} ${d.slice(5, 8)} ${d.slice(8)}`, ok: true };
  return { href: cleaned, display: (raw ?? "").trim() || "—", ok: false };
}

const dialKey = (id: number | string) => `lr_dial_${id}`;
function readDial(id: number | string): number | null {
  try { const v = Number(sessionStorage.getItem(dialKey(id))); return Number.isFinite(v) && v > 0 ? v : null; } catch { return null; }
}
function writeDial(id: number | string, ms: number) { try { sessionStorage.setItem(dialKey(id), String(ms)); } catch { /* private mode: state only */ } }

/**
 * The dial time of this card (this browser only) + `back`: true once the person returns to the panel after dialling.
 * `scrollRef` is scrolled into view on the return, so the result buttons are right under the thumb.
 */
export function useDialReturn(id: number | string, active: boolean) {   // id: order id (panel) or "p_<ref>" (/partner)
  const [dialedAt, setDialedAt] = useState<number | null>(null);
  const [back, setBack] = useState(false);
  const away = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => { setDialedAt(readDial(id)); }, [id]);
  useEffect(() => {
    if (!active) return;
    const onVis = () => {
      if (document.visibilityState === "hidden") return;
      if (!away.current) return;
      away.current = false;
      setBack(true);
      setTimeout(() => scrollRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }), 150);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [active]);
  const onDial = () => {
    const t = Date.now();
    writeDial(id, t);
    setDialedAt(t);
    away.current = true;
    // Desktop (no dialer leaves the page): still show the result buttons after a moment.
    setTimeout(() => { if (away.current && document.visibilityState === "visible") { away.current = false; setBack(true); } }, 4000);
  };
  // a dial older than 2 h is not "this call" any more
  const recent = dialedAt !== null && Date.now() - dialedAt < 2 * 3_600_000;
  return { dialedAt: recent ? dialedAt : null, back: back && recent, onDial, scrollRef };
}

export const sofiaHM = (ms: number) => new Date(ms).toLocaleTimeString("bg-BG", { timeZone: "Europe/Sofia", hour: "2-digit", minute: "2-digit" });

/** The big green "📞 Звънни" (За обаждане) or a smaller neutral one (other statuses), with "копирай" and the readable number. */
export function CallButton({ phone, prominent, onDial, light = false }: { phone: string | null | undefined; prominent: boolean; onDial?: () => void; light?: boolean }) {   // light: the /partner look
  const info = toE164(phone);
  const [copied, setCopied] = useState(false);
  if (!phone || !info.href) return <div style={{ margin: "12px 0 4px", color: "rgba(255,255,255,0.35)", fontSize: 14 }}>☎ няма телефон</div>;
  const copy = async () => {
    try { await navigator.clipboard.writeText(info.ok ? info.href : info.display); } catch {
      const t = document.createElement("textarea"); t.value = info.ok ? info.href : info.display; document.body.appendChild(t); t.select();
      try { document.execCommand("copy"); } catch { /* nothing more to try */ } t.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };
  // Layout (owner, 02.12.2026): phone (<768px) = the big button + "копирай" on one row, the number under them;
  // desktop (>=768px) = compact: "📞 Звънни  0888 806 571  копирай" on ONE row, the button sized by its content, 40px high.
  // Colour: green only when `prominent` (За обаждане / Нова / Не вдига - the caller decides), otherwise neutral.
  const size = prominent ? "flex-1 h-[52px] rounded-xl text-[18px] font-extrabold" : light ? "flex-1 h-11 rounded-[10px] text-[15px] font-bold" : "h-11 rounded-[10px] text-[14px] font-semibold";
  const colors: React.CSSProperties = prominent
    ? { background: "#1D9E75", color: "#fff", boxShadow: "0 4px 14px rgba(29,158,117,0.35)", border: "1px solid #3FC596" }
    : light ? { background: "#fff", color: "#0a0e1f", border: "1px solid #0a0e1f" }
    : { background: "rgba(255,255,255,0.05)", color: "rgba(255,255,255,0.85)", border: "0.5px solid rgba(255,255,255,0.2)" };
  return (
    <div data-testid="call-block" className="my-3 flex flex-wrap items-center gap-2 md:flex-nowrap md:gap-3">
        <a href={`tel:${info.href}`} onClick={onDial} data-testid="call-button" aria-label={`Звънни на ${info.display}`}
          className={`${size} inline-flex items-center justify-center gap-2 px-4 no-underline md:flex-none md:h-10 md:min-w-[160px] md:rounded-lg md:px-5 md:text-[14px] md:font-bold`}
          style={{ ...colors, textDecoration: "none" }}>
          <span aria-hidden>📞</span> Звънни
        </a>
      <span data-testid="call-number" className="order-3 basis-full md:order-none md:basis-auto inline-flex items-center gap-1.5 whitespace-nowrap"
        style={{ color: light ? "#0a0e1f" : "#85B7EB", fontSize: 15, fontWeight: 500, letterSpacing: "0.02em" }}>
        {info.display}
        {!info.ok && <span title="Номерът не е разпознат като български - провери го преди да звъннеш" style={{ color: light ? "#b45309" : "#FAC775", fontSize: 13 }}>⚠</span>}
      </span>
        <button type="button" onClick={copy} data-testid="call-copy" aria-label={`Копирай номера ${info.display}`}
          className={`order-2 md:order-none px-3 text-[12px] cursor-pointer ${prominent ? "h-[52px] rounded-xl" : "h-11 rounded-[10px]"} md:h-10 md:rounded-lg`}
          style={{ background: light ? "#fff" : "transparent", color: light ? "#3d3829" : "rgba(255,255,255,0.6)", border: light ? "1px solid #d8ccb3" : "0.5px solid rgba(255,255,255,0.2)" }}>
          копирай
        </button>
      {copied && (
        <div role="status" style={{ position: "fixed", left: "50%", bottom: "calc(24px + env(safe-area-inset-bottom))", transform: "translateX(-50%)", zIndex: 60,
          background: "#fff", color: "#0a0e1f", fontSize: 13, fontWeight: 700, padding: "8px 16px", borderRadius: 999, boxShadow: "0 8px 24px rgba(0,0,0,0.4)" }}>
          Копирано
        </div>
      )}
    </div>
  );
}
