"use client";
import { useEffect, useState, useTransition } from "react";
import { submitCountSheet } from "./actions";

export type SheetRow = { slug: string; name: string; sku: string; img: string };

const DRAFT_KEY = "lr-count-sheet-draft";

export function CountSheet({ rows }: { rows: SheetRow[] }) {
  const [vals, setVals] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  // the half-filled sheet survives a reload / a dropped signal on the phone (this browser only)
  useEffect(() => {
    try { const d = localStorage.getItem(DRAFT_KEY); if (d) setVals(JSON.parse(d) as Record<string, string>); } catch { /* no storage */ }
  }, []);
  const set = (slug: string, v: string) => {
    const clean = v.replace(/[^\d]/g, "").slice(0, 5);
    setVals((prev) => {
      const next = { ...prev, [slug]: clean };
      try { localStorage.setItem(DRAFT_KEY, JSON.stringify(next)); } catch { /* no storage */ }
      return next;
    });
  };
  const filled = rows.filter((r) => (vals[r.slug] ?? "") !== "").length;

  const send = () => {
    if (!filled) { setMsg({ ok: false, text: "Попълни поне едно поле." }); return; }
    if (!confirm(`Изпращам ${filled} от ${rows.length} артикула на Давид?`)) return;
    start(async () => {
      const r = await submitCountSheet(vals);
      setMsg({ ok: r.ok, text: r.message });
      if (r.ok) { setVals({}); try { localStorage.removeItem(DRAFT_KEY); } catch { /* no storage */ } }
    });
  };

  return (
    <div>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {rows.map((r) => (
          <label key={r.slug} style={{ display: "flex", alignItems: "center", gap: 12, background: "rgba(255,255,255,0.04)", border: "0.5px solid rgba(255,255,255,0.12)", borderRadius: 12, padding: "8px 10px" }}>
            {r.img ? <img src={r.img} alt="" width={52} height={52} style={{ width: 52, height: 52, objectFit: "contain", background: "#fff", borderRadius: 8, flexShrink: 0 }} /> : null}
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ display: "block", fontSize: 15, lineHeight: 1.25 }}>{r.name}</span>
              <span style={{ display: "block", fontSize: 11, color: "rgba(255,255,255,0.4)", fontFamily: "ui-monospace, monospace", marginTop: 2 }}>{r.sku}</span>
            </span>
            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              placeholder="бр."
              value={vals[r.slug] ?? ""}
              onChange={(e) => set(r.slug, e.target.value)}
              aria-label={`Бройка ${r.name}`}
              style={{ width: 76, height: 48, fontSize: 22, textAlign: "center", background: "rgba(255,255,255,0.07)", color: "#fff", border: "1px solid rgba(255,255,255,0.25)", borderRadius: 10, flexShrink: 0 }}
            />
          </label>
        ))}
      </div>
      <div style={{ position: "fixed", left: 0, right: 0, bottom: 0, background: "rgba(10,14,31,0.96)", borderTop: "0.5px solid rgba(255,255,255,0.15)", padding: "12px 16px calc(12px + env(safe-area-inset-bottom))" }}>
        <div style={{ maxWidth: 560, margin: "0 auto", display: "flex", alignItems: "center", gap: 12 }}>
          <span style={{ flex: 1, fontSize: 13, color: msg ? (msg.ok ? "#97C459" : "#F09595") : "rgba(255,255,255,0.6)" }}>
            {msg ? msg.text : `Попълнени ${filled} от ${rows.length}`}
          </span>
          <button onClick={send} disabled={pending} style={{ height: 46, padding: "0 20px", fontSize: 15, fontWeight: 600, background: "#fff", color: "#0a0e1f", border: 0, borderRadius: 10, opacity: pending ? 0.5 : 1 }}>
            {pending ? "..." : "Изпрати"}
          </button>
        </div>
      </div>
    </div>
  );
}
