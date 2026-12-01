"use client";
// "За пращане днес" (owner, 01.12.2026): the whole working screen of Коко and Деивид, phone first. Three big buttons, one under
// the other, then the parcels (oldest first). It knows nothing of groups or roles: the page hands it server actions that are
// already scoped to the signed-in person (lib/ship-today.ts). Nothing is stored in the browser.
import { useCallback, useEffect, useRef, useState } from "react";
import type { ShipRow, ShipSender } from "@/lib/ship-today";

type Msg = { ok: boolean; message: string };
export type ShipApi = {
  list: () => Promise<{ rows: ShipRow[]; sender: ShipSender }>;
  create: (id: number, retry: boolean) => Promise<Msg>;
  setOffice: (id: number, code: string) => Promise<Msg>;
  offices: (city: string | null) => Promise<{ c: string; n: string; a: string }[]>;
  print: () => Promise<Msg & { pdfBase64?: string; links: { ref: string; url: string }[] }>;
  handOver: (ids: number[]) => Promise<Msg & { done: number }>;
  saveSender: (name: string, phone: string) => Promise<Msg>;
};

const REFRESH_MS = 15_000;
const bigBtn = (on: boolean, color: string): React.CSSProperties => ({
  width: "100%", minHeight: 64, borderRadius: 14, border: "none", fontSize: 19, fontWeight: 700, padding: "12px 16px",
  background: on ? color : "#d9d4c8", color: on ? "#fff" : "#6b6456", cursor: on ? "pointer" : "not-allowed", textAlign: "center",
});
const why: React.CSSProperties = { margin: "6px 2px 0", fontSize: 15, color: "#6b6456", textAlign: "center" };
const today = () => new Date().toLocaleDateString("bg-BG", { timeZone: "Europe/Sofia", weekday: "long", day: "numeric", month: "long" });

// senderOnDemand (the owner looking at someone's screen): the sender form never opens by itself, only from its button, and it can be closed.
export function ShipToday({ api, initial, footer, senderOnDemand = false }: { api: ShipApi; initial: { rows: ShipRow[]; sender: ShipSender }; footer?: React.ReactNode; senderOnDemand?: boolean }) {
  const [rows, setRows] = useState(initial.rows);
  const [sender, setSender] = useState(initial.sender);
  const [busy, setBusy] = useState("");                 // the running action's text; every button is off while it is set
  const [note, setNote] = useState<Msg | null>(null);
  const [ask, setAsk] = useState(false);                // "Сигурен ли си?"
  const [senderOpen, setSenderOpen] = useState(false);  // owner: the sender form, opened by its button
  const [pdf, setPdf] = useState<{ url: string; links: { ref: string; url: string }[] } | null>(null);
  const lock = useRef(false);                           // double tap: the second one is ignored before React re-renders

  const reload = useCallback(async () => {
    try { const r = await api.list(); setRows(r.rows); setSender(r.sender); } catch { /* next round */ }
  }, [api]);
  useEffect(() => {
    const t = setInterval(() => { if (!lock.current && document.visibilityState === "visible") reload(); }, REFRESH_MS);
    return () => clearInterval(t);
  }, [reload]);

  const run = async (label: string, fn: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true; setBusy(label); setNote(null);
    try { await fn(); } catch { setNote({ ok: false, message: "Няма връзка. Провери интернета и опитай пак." }); }
    finally { await reload(); lock.current = false; setBusy(""); }
  };

  const toCreate = rows.filter((r) => r.state === "none" || (r.state === "error" && !r.officePick));
  const created = rows.filter((r) => r.state === "created");
  const toPrint = created.filter((r) => !r.printed);
  const toHand = created.filter((r) => r.printed);

  const createAll = () => run(`Създавам 1 от ${toCreate.length}…`, async () => {
    let ok = 0, bad = 0;
    for (let i = 0; i < toCreate.length; i++) {
      setBusy(`Създавам ${i + 1} от ${toCreate.length}…`);
      const r = await api.create(toCreate[i].id, toCreate[i].state === "error");
      if (r.ok) ok++; else bad++;
    }
    setNote({ ok: bad === 0, message: bad ? `Готово: ${ok} създадени, ${bad} с грешка (виж червените по-долу).` : `Готово: ${ok} създадени.` });
  });

  const printAll = () => {
    // the tab is opened NOW (inside the tap), or the phone blocks it as a pop-up; the PDF is put into it when it arrives
    const win = typeof window !== "undefined" ? window.open("", "_blank") : null;
    run("Събирам етикетите…", async () => {
      const r = await api.print();
      let url = "";
      if (r.pdfBase64) {
        const bytes = Uint8Array.from(atob(r.pdfBase64), (c) => c.charCodeAt(0));
        url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
        if (win) win.location.href = url;
      } else win?.close();
      setPdf(url || r.links.length ? { url, links: r.links } : null);
      setNote({ ok: r.ok, message: r.message });
    });
  };

  const handOver = () => { setAsk(false); run("Отбелязвам…", async () => { const r = await api.handOver(toHand.map((x) => x.id)); setNote(r); setPdf(null); }); };

  const createWhy = toCreate.length ? "" : rows.length ? "Всички пратки вече имат товарителница." : "Няма пратки за създаване.";
  const printWhy = toPrint.length ? "" : !created.length ? "Първо създай товарителниците." : "Всички етикети са принтирани.";
  const handWhy = toHand.length ? "" : !created.length ? "Първо създай товарителниците." : "Първо принтирай етикетите.";

  return (
    <main style={{ maxWidth: 640, margin: "0 auto", padding: "16px 16px 48px", color: "#0a0e1f", fontSize: 17 }}>
      <h1 style={{ fontSize: 26, fontWeight: 800, margin: "4px 0 2px" }}>За пращане днес</h1>
      <p style={{ margin: 0, color: "#6b6456", fontSize: 15 }}>{today()}</p>
      {!sender.missing && (
        <p style={{ margin: "8px 0 0", fontSize: 14, color: "#6b6456" }}>
          Подател: Лоренцо Ричи ЕООД · лице за контакт: {sender.name}, {sender.phone} · {sender.officeName ?? "офис на Еконт"}{sender.officeCode ? ` (${sender.officeCode})` : ""}
        </p>
      )}
      {senderOnDemand && (
        <div style={{ margin: "8px 0 0", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          {sender.missing && <span data-testid="sender-missing" style={{ fontSize: 14, color: "#8a5a00" }}>Няма лице за контакт (име и телефон).</span>}
          <button type="button" data-testid="sender-open" onClick={() => setSenderOpen(true)}
            style={{ fontSize: 14, fontWeight: 700, padding: "6px 12px", borderRadius: 8, border: "1px solid #c9bda4", background: "#fff", color: "#0a0e1f", cursor: "pointer" }}>
            Лице за контакт
          </button>
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 14, marginTop: 18 }}>
        <div>
          <button type="button" data-testid="ship-create" disabled={!!busy || !toCreate.length} onClick={createAll} style={bigBtn(!busy && !!toCreate.length, "#0F6E56")}>
            Създай товарителници ({toCreate.length})
          </button>
          {createWhy && <p style={why}>{createWhy}</p>}
        </div>
        <div>
          <button type="button" data-testid="ship-print" disabled={!!busy || !toPrint.length} onClick={printAll} style={bigBtn(!busy && !!toPrint.length, "#0a0e1f")}>
            Принтирай всички етикети ({toPrint.length})
          </button>
          {printWhy && <p style={why}>{printWhy}</p>}
        </div>
        <div>
          <button type="button" data-testid="ship-hand" disabled={!!busy || !toHand.length} onClick={() => setAsk(true)} style={bigBtn(!busy && !!toHand.length, "#B5651D")}>
            Пакетирано и предадено ({toHand.length})
          </button>
          {handWhy && <p style={why}>{handWhy}</p>}
        </div>
      </div>

      {busy && <p role="status" style={{ marginTop: 16, padding: "14px 16px", borderRadius: 12, background: "#fff7e6", border: "1px solid #e8c37a", fontSize: 18, fontWeight: 700, textAlign: "center" }}>{busy}</p>}
      {note && !busy && (
        <p role="status" style={{ marginTop: 16, padding: "14px 16px", borderRadius: 12, fontSize: 17, background: note.ok ? "#eaf5df" : "#fdecea", border: `1px solid ${note.ok ? "#97C459" : "#E24B4A"}`, color: note.ok ? "#27500a" : "#8a1c1c" }}>{note.message}</p>
      )}
      {pdf && !busy && (
        <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
          {pdf.url && <a href={pdf.url} target="_blank" rel="noopener" style={{ fontSize: 17, fontWeight: 700, color: "#0a0e1f", textDecoration: "underline" }}>Отвори етикетите (PDF) отново</a>}
          {pdf.links.map((l) => <a key={l.ref} href={l.url} target="_blank" rel="noopener" style={{ fontSize: 16, color: "#0a0e1f", textDecoration: "underline" }}>Етикет на {l.ref} (отделно)</a>)}
        </div>
      )}

      <section style={{ marginTop: 26, display: "flex", flexDirection: "column", gap: 12 }} data-testid="ship-list">
        {rows.length === 0 ? (
          <p data-testid="ship-empty" style={{ textAlign: "center", fontSize: 26, fontWeight: 800, color: "#27500a", padding: "40px 0" }}>Няма пратки за днес ✓</p>
        ) : rows.map((r) => <Parcel key={r.id} r={r} api={api} disabled={!!busy} run={run} />)}
      </section>

      {footer}

      {ask && (
        <Modal>
          <p style={{ fontSize: 22, fontWeight: 800, margin: "0 0 8px" }}>Сигурен ли си? {toHand.length} {toHand.length === 1 ? "пратка" : "пратки"}</p>
          <p style={{ fontSize: 16, color: "#6b6456", margin: "0 0 18px" }}>Отбелязваш ги като пакетирани и предадени на Еконт. Те изчезват от списъка.</p>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <button type="button" data-testid="ship-hand-yes" onClick={handOver} style={bigBtn(true, "#B5651D")}>Да, предадени са</button>
            <button type="button" onClick={() => setAsk(false)} style={{ ...bigBtn(true, "#fff"), color: "#0a0e1f", border: "1px solid #c9bda4" }}>Не, назад</button>
          </div>
        </Modal>
      )}
      {senderOnDemand
        ? senderOpen && <SenderForm sender={sender} api={api} onSaved={async () => { await reload(); setSenderOpen(false); }} onClose={() => setSenderOpen(false)} />
        : sender.missing && <SenderForm sender={sender} api={api} onSaved={reload} />}
    </main>
  );
}

function Parcel({ r, api, disabled, run }: { r: ShipRow; api: ShipApi; disabled: boolean; run: (label: string, fn: () => Promise<void>) => Promise<void> }) {
  const [offices, setOffices] = useState<{ c: string; n: string; a: string }[] | null>(null);
  const [office, setOffice] = useState("");
  const [msg, setMsg] = useState("");
  useEffect(() => { if (r.officePick && !offices) api.offices(r.city).then(setOffices).catch(() => setOffices([])); }, [r.officePick, r.city, offices, api]);
  const red = r.state === "error";
  const retry = () => run("Опитвам пак…", async () => {
    const res = r.officePick ? await api.setOffice(r.id, office) : await api.create(r.id, true);
    setMsg(res.ok ? "" : res.message);
  });

  return (
    <article data-testid={`parcel-${r.ref}`} style={{ background: red ? "#fdecea" : "#fff", border: `${red ? 2 : 1}px solid ${red ? "#E24B4A" : "#e3d9c4"}`, borderRadius: 14, padding: "14px 16px" }}>
      <p style={{ margin: 0, fontSize: 19, fontWeight: 800 }}>{r.name}</p>
      <p style={{ margin: "4px 0 0", fontSize: 16 }}>{r.products.join(", ") || "—"}</p>
      <p style={{ margin: "4px 0 0", fontSize: 15, color: "#6b6456" }}>{r.place}</p>
      <p style={{ margin: "4px 0 0", fontSize: 16, fontWeight: 700 }} data-testid="parcel-cod">
        {r.paidByCard ? "Платено с карта: без наложен платеж" : `Наложен платеж: €${r.cod.toFixed(2)}`}
      </p>
      {r.mixed && <p data-testid="parcel-mixed" style={{ margin: "6px 0 0", fontSize: 15, padding: "6px 10px", borderRadius: 8, background: "#fff4d6", border: "1px solid #e8c37a", color: "#6b4a00" }}>{r.mixed}</p>}
      <div style={{ marginTop: 10, fontSize: 16, fontWeight: 700 }}>
        {r.state === "created" && <span style={{ color: "#27500a" }}>Товарителница {r.number}{r.printed ? " · принтирана" : " · за принтиране"}</span>}
        {r.state === "none" && <span style={{ color: "#6b6456" }}>Няма товарителница</span>}
        {r.state === "pending" && <span style={{ color: "#8a5a00" }}>Създава се…</span>}
        {red && <span style={{ color: "#8a1c1c" }}>{msg || r.error}</span>}
      </div>
      {red && (
        <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
          {r.officePick && (
            <select value={office} onChange={(e) => setOffice(e.target.value)} aria-label="Офис на Еконт" style={{ fontSize: 17, padding: "12px 10px", borderRadius: 10, border: "1px solid #c9bda4", background: "#fff" }}>
              <option value="">{offices ? "Избери офис на Еконт" : "Зареждам офисите…"}</option>
              {(offices ?? []).map((o) => <option key={o.c} value={o.c}>{o.n}{o.a ? `, ${o.a}` : ""}</option>)}
            </select>
          )}
          <button type="button" disabled={disabled || (r.officePick && !office)} onClick={retry}
            style={{ minHeight: 52, borderRadius: 12, border: "none", fontSize: 17, fontWeight: 700, background: disabled || (r.officePick && !office) ? "#d9d4c8" : "#E24B4A", color: "#fff" }}>
            Опитай пак
          </button>
        </div>
      )}
    </article>
  );
}

function Modal({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 60, background: "rgba(10,14,31,0.6)", display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div role="dialog" aria-modal="true" style={{ background: "#f5f0e8", width: "100%", maxWidth: 520, borderRadius: "18px 18px 0 0", padding: "22px 18px calc(22px + env(safe-area-inset-bottom))", color: "#0a0e1f" }}>{children}</div>
    </div>
  );
}

/** First time (the group has no sender name / phone): cannot be closed until both are saved. The office is the owner's.
 *  onClose (the owner's button version): a "Затвори" button, nothing saved. */
function SenderForm({ sender, api, onSaved, onClose }: { sender: ShipSender; api: ShipApi; onSaved: () => Promise<void>; onClose?: () => void }) {
  const [name, setName] = useState(sender.name);
  const [phone, setPhone] = useState(sender.phone);
  const [msg, setMsg] = useState("");
  const [saving, setSaving] = useState(false);
  const field: React.CSSProperties = { width: "100%", fontSize: 18, padding: "14px 12px", borderRadius: 10, border: "1px solid #c9bda4", background: "#fff", color: "#0a0e1f" };
  const save = async () => {
    setSaving(true); setMsg("");
    try { const r = await api.saveSender(name, phone); if (r.ok) await onSaved(); else setMsg(r.message); }
    catch { setMsg("Няма връзка. Опитай пак."); } finally { setSaving(false); }
  };
  return (
    <Modal>
      <div data-testid="sender-form">
        <p style={{ fontSize: 22, fontWeight: 800, margin: "0 0 6px" }}>Лице за контакт</p>
        <p style={{ fontSize: 15, color: "#6b6456", margin: "0 0 14px" }}>Подател на товарителницата е винаги „Лоренцо Ричи ЕООД“. Тук е човекът, който предава пратките: името и телефонът му се пишат до фирмата. Попълва се само веднъж.</p>
        <label style={{ display: "block", fontSize: 15, fontWeight: 700, marginBottom: 4 }}>Име и фамилия</label>
        <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" style={field} />
        <label style={{ display: "block", fontSize: 15, fontWeight: 700, margin: "12px 0 4px" }}>Телефон</label>
        <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="tel" style={field} />
        <label style={{ display: "block", fontSize: 15, fontWeight: 700, margin: "12px 0 4px" }}>Офис на Еконт (не се сменя оттук)</label>
        <input value={`${sender.officeName ?? "офис"}${sender.officeCode ? ` (${sender.officeCode})` : ""}`} disabled readOnly style={{ ...field, background: "#ece6d9", color: "#6b6456" }} />
        {msg && <p style={{ color: "#8a1c1c", fontSize: 16, margin: "10px 0 0" }}>{msg}</p>}
        <button type="button" data-testid="sender-save" disabled={saving} onClick={save} style={{ ...bigBtn(!saving, "#0F6E56"), marginTop: 16 }}>{saving ? "Записвам…" : "Запази"}</button>
        {onClose && <button type="button" data-testid="sender-close" disabled={saving} onClick={onClose} style={{ ...bigBtn(true, "#fff"), color: "#0a0e1f", border: "1px solid #c9bda4", marginTop: 10 }}>Затвори</button>}
      </div>
    </Modal>
  );
}
