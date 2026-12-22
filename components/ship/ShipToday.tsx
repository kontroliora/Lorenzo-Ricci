"use client";
// "За пращане днес" (owner, 01.12.2026): the whole working screen of Коко and Деивид, phone first. Three big buttons, one under
// the other, then the parcels (oldest first). It knows nothing of groups or roles: the page hands it server actions that are
// already scoped to the signed-in person (lib/ship-today.ts). Nothing is stored in the browser.
import { BUILD_ID } from "@/lib/build-version";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ShipRow, ShipSender } from "@/lib/ship-today";
import { MixedBlock } from "./MixedBlock";

type Msg = { ok: boolean; message: string };

/** The product photo of one line (owner 05.12.2026: Коко и Деивид виждат какво пращат). Tap = full size. */
function ProductPic({ src, alt }: { src: string | null; alt: string }) {
  const [failed, setFailed] = useState(false);
  const box = { width: 72, height: 72, flexShrink: 0, borderRadius: 10, overflow: "hidden", background: "#f4efe4", border: "1px solid #e3d9c4", display: "flex", alignItems: "center", justifyContent: "center", color: "#b8ad96", fontSize: 20 } as const;
  if (!src || failed) return <div style={box}>◈</div>;
  return (
    <a href={src} target="_blank" rel="noreferrer" style={box}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={alt} width={72} height={72} loading="lazy" onError={() => setFailed(true)} style={{ width: 72, height: 72, objectFit: "cover" }} />
    </a>
  );
}
export type ShipApi = {
  list: () => Promise<{ rows: ShipRow[]; sender: ShipSender }>;
  create: (id: number, retry: boolean, clientBuild?: string) => Promise<Msg>;
  setOffice: (id: number, code: string) => Promise<Msg>;
  /** "Въведи номер на товарителница ръчно": checked in Econt, saved on the parcel; confirm = differs, needs an explicit "yes". */
  manual?: (id: number, number: string, confirmed: boolean) => Promise<Msg & { confirm?: boolean }>;
  offices: (city: string | null) => Promise<{ c: string; n: string; a: string }[]>;
  /** "Анулирай товарителницата": annuls the parcel's label in Econt (refused once Econt took it); then Създай / ръчен номер. */
  annul?: (id: number) => Promise<Msg>;
  /** "✕ Откажи поръчката" ("✕ Анулирай поръчката" while there is no waybill; absent = no button): the whole order -> "Отказана". */
  cancel?: (id: number, category: string, reason: string) => Promise<Msg>;
  /** Коко (owner 22.12.2026): the button only on his own orders that have no waybill. The server checks it again. */
  cancelNoLabelOnly?: boolean;
  /** "Принтирай всички": the link to every not yet printed label (nothing is marked), or (old /partner) the PDF as base64. */
  print: () => Promise<Msg & { url?: string; ids?: number[]; pdfBase64?: string; links?: { ref: string; url: string }[] }>;
  /** "🖨 Принтирай пак": the link to ONE parcel's label. */
  printOne?: (id: number) => Promise<Msg & { url?: string; ids?: number[] }>;
  /** After the PDF came back: these parcels are printed. */
  markPrinted?: (ids: number[]) => Promise<Msg>;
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

// Since 02.12.2026 this is the "За изпълнение" view of the orders board (the separate "За пращане днес" page is gone). The contact
// person (name + phone) is filled ONLY by the owner in "⚙ Подател по групи": no form here. owner: a small yellow banner when it is
// missing (Коко / Деивид never see it). embedded: no page title (the board's status bar says where you are).
// afterSteps: shown right under the three buttons (the board puts "Намери ръчно направени товарителници в Еконт" there).
/** The date and hour the customer ordered, the same as on the order card in "За обаждане" (Sofia time). */
const orderedText = (iso: string) => {
  try { return new Date(iso).toLocaleString("bg-BG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Sofia" }); }
  catch { return iso; }
};

export function ShipToday({ api, initial, footer, afterSteps, owner = false, embedded = false }: { api: ShipApi; initial: { rows: ShipRow[]; sender: ShipSender }; footer?: React.ReactNode; afterSteps?: React.ReactNode; owner?: boolean; embedded?: boolean }) {
  const [rows, setRows] = useState(initial.rows);
  const [sender, setSender] = useState(initial.sender);
  const [busy, setBusy] = useState("");                 // the running action's text; every button is off while it is set
  const [note, setNote] = useState<Msg | null>(null);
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

  // never retried in bulk: an office still to pick, or Econt did not answer (the label may exist there: a second one)
  const toCreate = rows.filter((r) => r.state === "none" || (r.state === "error" && !r.officePick && !r.noRetry));
  const created = rows.filter((r) => r.state === "created");
  const toPrint = created.filter((r) => !r.printed);

  const createAll = () => run(`Създавам 1 от ${toCreate.length}…`, async () => {
    let ok = 0, bad = 0;
    for (let i = 0; i < toCreate.length; i++) {
      setBusy(`Създавам ${i + 1} от ${toCreate.length}…`);
      const r = await api.create(toCreate[i].id, toCreate[i].state === "error", BUILD_ID);
      if (r.ok) ok++; else bad++;
    }
    setNote({ ok: bad === 0, message: bad ? `Готово: ${ok} създадени, ${bad} с грешка (виж червените по-долу).` : `Готово: ${ok} създадени.` });
  });

  // Printing (02.12.2026): the PDF is fetched FIRST (same origin, the session goes with it); only the parcels whose labels are in it
  // are marked printed; a label that did not come back is red on its parcel with the reason ("Етикетът не се отвори") and stays
  // "за принтиране", so "Принтирай всички" takes it again. Then the same link opens in THIS tab (no pop-up: phones block those).
  const [printErr, setPrintErr] = useState<Record<number, string>>({});
  const openLabels = async (url: string, ids: number[]): Promise<boolean> => {
    let res: Response;
    try { res = await fetch(url, { cache: "no-store" }); } catch { res = new Response(null, { status: 599 }); }
    const isPdf = res.ok && /pdf/i.test(res.headers.get("content-type") ?? "");
    const failed: { id: number; reason: string }[] = (() => { try { return JSON.parse(decodeURIComponent(res.headers.get("X-Failed-Parcels") ?? "")); } catch { return []; } })();
    const included = isPdf ? String(res.headers.get("X-Included-Parcels") ?? "").split(",").map(Number).filter(Boolean) : [];
    let reason = "";
    if (!isPdf) {
      const t = res.status === 599 ? "" : await res.text().catch(() => "");
      reason = t.replace(/<[^>]+>/g, " ").replace(/←[\s\S]*$/, "").replace(/\s+/g, " ").trim() || (res.status === 599 ? "няма връзка" : `грешка ${res.status}`);
    }
    setPrintErr((cur) => {
      const next = { ...cur };
      for (const id of included) delete next[id];
      for (const f of failed) next[f.id] = f.reason;
      if (!isPdf) for (const id of ids) if (!next[id]) next[id] = reason;
      return next;
    });
    if (!isPdf) { setNote({ ok: false, message: `Етикетът не се отвори: ${reason}` }); return false; }
    if (included.length && api.markPrinted) await api.markPrinted(included);
    setPdf({ url, links: [] });
    setNote({ ok: !failed.length, message: failed.length ? `Отварям ${included.length}. ${failed.length} не се отвориха (червено по-долу): натисни „Опитай пак“ на тях.` : "Отварям етикетите…" });
    window.location.assign(url);
    return true;
  };

  const printAll = () => run("Събирам етикетите…", async () => {
    const r = await api.print();
    if (r.url) { await openLabels(r.url, r.ids ?? []); return; }
    if (r.pdfBase64) {   // the old /partner page: the PDF itself as base64
      const bytes = Uint8Array.from(atob(r.pdfBase64), (c) => c.charCodeAt(0));
      setPdf({ url: URL.createObjectURL(new Blob([bytes], { type: "application/pdf" })), links: r.links ?? [] });
    }
    setNote({ ok: r.ok, message: r.message });
  });

  const printOne = (id: number) => run("Отварям етикета…", async () => {
    if (!api.printOne) return;
    const r = await api.printOne(id);
    if (r.url) await openLabels(r.url, [id]);
    else { setPrintErr((cur) => ({ ...cur, [id]: r.message })); setNote({ ok: false, message: r.message }); }
  });

  const createWhy = toCreate.length ? "" : rows.length ? "Всички пратки вече имат товарителница." : "Няма пратки за създаване.";
  const printWhy = toPrint.length ? "" : !created.length ? "Първо създай товарителниците." : "Всички етикети са принтирани: занеси пратките в Еконт.";

  return (
    <main data-form-open={busy ? "1" : undefined} style={{ maxWidth: 640, margin: "0 auto", padding: "16px 16px 48px", color: "#0a0e1f", fontSize: 17 }}>
      {!embedded && <h1 style={{ fontSize: 26, fontWeight: 800, margin: "4px 0 2px" }}>За пращане днес</h1>}
      <p style={{ margin: 0, color: "#6b6456", fontSize: 15 }}>{today()}</p>
      {owner && !sender.missing && (   /* Коко / Деивид: their sender never changes, no line (owner 08.12.2026) */
        <p style={{ margin: "8px 0 0", fontSize: 14, color: "#6b6456" }}>
          Подател: Лоренцо Ричи ЕООД · лице за контакт: {sender.name}, {sender.phone} · {sender.officeName ?? "офис на Еконт"}{sender.officeCode ? ` (${sender.officeCode})` : ""}
        </p>
      )}
      {owner && sender.missing && (
        <p data-testid="sender-missing" style={{ margin: "8px 0 0", padding: "6px 10px", borderRadius: 8, background: "#fff4d6", border: "1px solid #e8c37a", fontSize: 13, color: "#6b4a00" }}>
          Липсва лице за контакт (име и телефон) за тази група: попълни го в „⚙ Подател по групи“.
        </p>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 14, marginTop: 18 }}>
        <div>
          <button type="button" data-testid="ship-create" disabled={!!busy || !toCreate.length} onClick={createAll} style={bigBtn(!busy && !!toCreate.length, "#0F6E56")}>
            1 · Създай товарителници ({toCreate.length})
          </button>
          {createWhy && <p style={why}>{createWhy}</p>}
        </div>
        <div>
          <button type="button" data-testid="ship-print" disabled={!!busy || !toPrint.length} onClick={printAll} style={bigBtn(!busy && !!toPrint.length, "#0a0e1f")}>
            2 · Принтирай етикетите ({toPrint.length})
          </button>
          {printWhy && <p style={why}>{printWhy}</p>}
        </div>
      </div>
      <details data-testid="ship-howto" style={{ margin: "12px 2px 0", fontSize: 15, color: "#3d382e" }} open={owner && rows.some((r) => r.state === "error")}>{/* folded for Коко / Деивид (owner 08.12.2026) */}
        <summary style={{ cursor: "pointer", fontWeight: 700 }}>Как се работи</summary>
        <ol style={{ margin: "6px 0 0", paddingLeft: 22 }}>
          <li>Натискаш „Създай товарителници“.</li>
          <li>Натискаш „Принтирай“, лепиш етикетите и носиш пратките в Еконт.</li>
        </ol>
        <p style={{ margin: "6px 0 0" }}>Останалото системата го отчита сама.</p>
        <p style={{ margin: "6px 0 0", color: "#8a1c1c", fontWeight: 600 }}>Ако на някоя пратка пише червено, правиш товарителницата в приложението на Еконт (с наложен платеж: отбележи „Преглед“ и „Тест“) и въвеждаш номера ѝ в панела.</p>
      </details>
      {afterSteps && <div style={{ marginTop: 14 }}>{afterSteps}</div>}

      {busy && <p role="status" style={{ marginTop: 16, padding: "14px 16px", borderRadius: 12, background: "#fff7e6", border: "1px solid #e8c37a", fontSize: 18, fontWeight: 700, textAlign: "center" }}>{busy}</p>}
      {note && !busy && (
        <p role="status" style={{ marginTop: 16, padding: "14px 16px", borderRadius: 12, fontSize: 17, background: note.ok ? "#eaf5df" : "#fdecea", border: `1px solid ${note.ok ? "#97C459" : "#E24B4A"}`, color: note.ok ? "#27500a" : "#8a1c1c" }}>{note.message}</p>
      )}
      {pdf && !busy && (
        <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
          {pdf.url && <a href={pdf.url} style={{ fontSize: 17, fontWeight: 700, color: "#0a0e1f", textDecoration: "underline" }}>Отвори етикетите (PDF) отново</a>}
          {pdf.links.map((l) => <a key={l.ref} href={l.url} target="_blank" rel="noopener" style={{ fontSize: 16, color: "#0a0e1f", textDecoration: "underline" }}>Етикет на {l.ref} (отделно)</a>)}
        </div>
      )}

      <section style={{ marginTop: 26, display: "flex", flexDirection: "column", gap: 12 }} data-testid="ship-list">
        {rows.length === 0 ? (
          <p data-testid="ship-empty" style={{ textAlign: "center", fontSize: 26, fontWeight: 800, color: "#27500a", padding: "40px 0" }}>Няма пратки за днес ✓</p>
        ) : rows.map((r) => <Parcel key={r.id} r={r} api={api} disabled={!!busy} run={run} onCancelled={(message) => { setRows((cur) => cur.filter((x) => x.id !== r.id)); setNote({ ok: true, message }); }} printErr={printErr[r.id]} onPrint={api.printOne ? () => printOne(r.id) : undefined} />)}
      </section>

      {footer}

    </main>
  );
}

const pill: React.CSSProperties = { padding: "8px 12px", borderRadius: 20, border: "1px solid #c9bda4", background: "#fff", color: "#0a0e1f", fontSize: 15, fontWeight: 600 };

function Parcel({ r, api, disabled, run, onCancelled, printErr, onPrint }: { onCancelled: (message: string) => void; r: ShipRow; api: ShipApi; disabled: boolean; run: (label: string, fn: () => Promise<void>) => Promise<void>; printErr?: string; onPrint?: () => void }) {
  const [offices, setOffices] = useState<{ c: string; n: string; a: string }[] | null>(null);
  const [office, setOffice] = useState("");
  const [msg, setMsg] = useState("");
  const [cancelStep, setCancelStep] = useState<"closed" | "confirm">("closed");
  const [cancelMsg, setCancelMsg] = useState("");
  const whole = r.mixed ? "\nСмесена поръчка: отказва се ЦЯЛАТА поръчка, и пратката на Коко." : "";
  const label = r.state === "created" ? `\nТоварителница ${r.number} се анулира в Еконт.` : "";
  const noLabel = r.state === "none" || (r.state === "error" && !r.noRetry);
  const canCancel = !!api.cancel && (!api.cancelNoLabelOnly || (noLabel && !r.mixed));
  const doCancel = (category: string, reason: string) => {
    if (!api.cancel) return;
    run("Отказвам поръчката…", async () => {
      const res = await api.cancel!(r.id, category, reason);
      if (res.ok) { setCancelStep("closed"); onCancelled(res.message); }   // off the list at once, the answer stays at the top
      else setCancelMsg(res.message || "Отказът не се записа. Опитай пак.");
    });
  };
  useEffect(() => { if (r.officePick && !offices) api.offices(r.city).then(setOffices).catch(() => setOffices([])); }, [r.officePick, r.city, offices, api]);
  const red = r.state === "error";
  const alarm = red || (r.state === "created" && r.notHanded);   // a label Econt has not taken for 24 h+: red frame only (no "Опитай пак")
  const retry = () => run("Опитвам пак…", async () => {
    const res = r.officePick && office ? await api.setOffice(r.id, office) : await api.create(r.id, true, BUILD_ID);
    setMsg(res.ok ? "" : res.message);
  });

  return (
    <article data-testid={`parcel-${r.ref}`} data-form-open={cancelStep !== "closed" || office !== "" ? "1" : undefined} style={{ background: alarm ? "#fdecea" : "#fff", border: `${alarm ? 2 : 1}px solid ${alarm ? "#E24B4A" : r.mixed ? "#E8730C" : "#e3d9c4"}`, borderRadius: 14, padding: "14px 16px" }}>
      {r.mixed && <div data-testid="parcel-mixed" style={{ marginBottom: 8 }}><MixedBlock info={r.mixed} /></div>}
      <p style={{ margin: 0, fontSize: 19, fontWeight: 800 }}>{r.name}</p>
      {r.orderedAt && <p data-testid="parcel-ordered-at" style={{ margin: "2px 0 0", fontSize: 14, color: "#6b6456" }}>Поръчана: {orderedText(r.orderedAt)} · {r.ref}</p>}
      {r.pics?.length ? (
        <div data-testid="parcel-products" style={{ display: "flex", flexDirection: "column", gap: 8, margin: "8px 0 2px" }}>
          {r.products.map((line, i) => (
            <div key={i} style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <ProductPic src={r.pics[i]?.src ?? null} alt={r.pics[i]?.name ?? line} />
              <span style={{ fontSize: 16, lineHeight: 1.35 }}>{line}</span>
            </div>
          ))}
        </div>
      ) : (
        <p style={{ margin: "4px 0 0", fontSize: 16 }}>{r.products.join(", ") || "—"}</p>
      )}
      <p style={{ margin: "4px 0 0", fontSize: 15, color: "#6b6456" }}>{r.place}</p>
      <p style={{ margin: "4px 0 0", fontSize: 16, fontWeight: 700 }} data-testid="parcel-cod">
        {r.paidByCard ? "Платено с карта: без наложен платеж" : `Наложен платеж: €${r.cod.toFixed(2)}${r.shipping > 0 ? " + доставката (плаща я клиентът в Еконт)" : ""}`}
      </p>
      {r.phone && <p style={{ margin: "4px 0 0", fontSize: 16 }}>Телефон: <a href={`tel:${r.phone.replace(/[^\d+]/g, "")}`} style={{ color: "#0a0e1f", fontWeight: 700 }}>{r.phone}</a></p>}
      {r.notes.length > 0 && (
        <div data-testid="parcel-notes" style={{ margin: "6px 0 0", fontSize: 15, padding: "6px 10px", borderRadius: 8, background: "#eef3fb", border: "1px solid #b9cbe6", color: "#1d3557" }}>
          <b>{r.notes.length > 1 ? "Бележки" : "Бележка"}:</b>
          {r.notes.map((n, i) => <div key={i}>{n}</div>)}
        </div>
      )}
      <div style={{ marginTop: 10, fontSize: 16, fontWeight: 700 }}>
        {r.state === "created" && <span style={{ color: "#27500a" }}>Товарителница {r.number}{r.manual ? " · въведена ръчно (етикетът е от приложението на Еконт)" : r.printed ? " · принтирана" : " · за принтиране"}</span>}
        {r.state === "created" && !r.manual && onPrint && !printErr && (
          <button type="button" data-testid="parcel-reprint" disabled={disabled} onClick={onPrint}
            style={{ marginLeft: 10, padding: "6px 12px", borderRadius: 10, border: "1px solid #0a0e1f", background: "#fff", color: "#0a0e1f", fontSize: 15, fontWeight: 700 }}>
            🖨 Принтирай пак
          </button>
        )}
        {r.state === "created" && !r.manual && api.annul && (
          <button type="button" data-testid="parcel-annul" disabled={disabled}
            onClick={() => { if (window.confirm(`Анулирай товарителница ${r.number} в Еконт? После направи нова („Създай“) или въведи номера на нова ръчно.`)) run("Анулирам…", async () => { const res = await api.annul!(r.id); setMsg(res.message); }); }}
            style={{ marginLeft: 10, padding: "6px 12px", borderRadius: 10, border: "1px solid #b42318", background: "#fff", color: "#b42318", fontSize: 15, fontWeight: 700 }}>
            Анулирай
          </button>
        )}
        {r.state === "created" && r.notHanded && <span data-testid="parcel-not-handed" style={{ display: "inline-block", marginLeft: 8, padding: "2px 10px", borderRadius: 20, background: "#E24B4A", border: "1px solid #b42318", color: "#fff", fontSize: 14, fontWeight: 800 }}>Не е предадена в Еконт{r.labelAt ? ` от ${orderedText(r.labelAt)}` : ""}: занеси я ДНЕС{r.paidByCard ? " (клиентът е платил)" : ""}</span>}
        {r.state === "none" && <span style={{ color: "#6b6456" }}>Няма товарителница</span>}
        {r.state === "pending" && <span style={{ color: "#8a5a00" }}>Създава се…</span>}
        {red && <span style={{ color: "#8a1c1c" }}>{msg || r.error}</span>}
      </div>
      {!red && msg && <p data-testid="parcel-msg" style={{ margin: "6px 0 0", fontSize: 15, fontWeight: 700, color: "#6b4a00" }}>{msg}</p>}
      {red && (
        <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
          {r.officePick && (
            <select value={office} onChange={(e) => setOffice(e.target.value)} aria-label="Офис на Еконт" style={{ fontSize: 17, padding: "12px 10px", borderRadius: 10, border: "1px solid #c9bda4", background: "#fff" }}>
              <option value="">{offices ? "Избери офис на Еконт" : "Зареждам офисите…"}</option>
              {(offices ?? []).map((o) => <option key={o.c} value={o.c}>{o.n}{o.a ? `, ${o.a}` : ""}</option>)}
            </select>
          )}
          {!r.noRetry && (
            <button type="button" disabled={disabled || (r.officeRequired && !office)} onClick={retry}
              style={{ minHeight: 52, borderRadius: 12, border: "none", fontSize: 17, fontWeight: 700, background: disabled || (r.officeRequired && !office) ? "#d9d4c8" : "#E24B4A", color: "#fff" }}>
              {r.officePick && office ? "Запази офиса и Опитай пак" : "Опитай пак"}
            </button>
          )}
        </div>
      )}
      {canCancel && (
        <div data-testid="parcel-cancel" style={{ marginTop: 12, paddingTop: 10, borderTop: "1px dashed #d8cdb6" }}>
          {cancelMsg && <p style={{ margin: "0 0 8px", fontSize: 15, fontWeight: 700, color: "#8a1c1c" }}>{cancelMsg}</p>}
          {cancelStep === "closed" && (
            r.paidByCard
              ? <span style={{ fontSize: 14, color: "#6b6456" }}>Платена с карта: отказ само от Давид (връща парите).</span>
              : <button type="button" disabled={disabled} onClick={() => { setCancelMsg(""); setCancelStep("confirm"); }}
                  style={{ padding: "8px 14px", borderRadius: 10, border: "1px solid #b42318", background: "#fff", color: "#b42318", fontSize: 15, fontWeight: 700 }}>
                  {noLabel ? "✕ Анулирай поръчката" : "✕ Откажи поръчката"}
                </button>
          )}
          {/* Отказ (owner 04.12.2026): no reason any more - one question "Сигурни ли сте?" ДА / НЕ */}
          {cancelStep !== "closed" && (
            <div data-testid="cancel-confirm" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <span style={{ fontSize: 15, fontWeight: 800, color: "#b42318" }}>Сигурни ли сте, че отказвате поръчка {r.ref}?</span>
              {r.cancelReason && <span style={{ fontSize: 14, color: "#6b4a00" }}>Причина: {r.cancelReason}</span>}
              {(label || whole) && <span style={{ fontSize: 14, color: "#6b4a00", whiteSpace: "pre-line" }}>{(label + whole).trim()}</span>}
              <div style={{ display: "flex", gap: 8 }}>
                <button type="button" disabled={disabled} onClick={() => doCancel("refused", "")} style={{ ...pill, background: "#b42318", color: "#fff", border: "none", fontWeight: 800 }}>ДА</button>
                <button type="button" disabled={disabled} onClick={() => setCancelStep("closed")} style={pill}>НЕ</button>
              </div>
            </div>
          )}
        </div>
      )}
      {r.state === "created" && printErr && (
        <div data-testid="parcel-print-error" style={{ marginTop: 10, padding: "10px 12px", borderRadius: 10, background: "#fdecea", border: "2px solid #E24B4A" }}>
          <p style={{ margin: 0, color: "#8a1c1c", fontWeight: 700, fontSize: 16 }}>Етикетът не се отвори{printErr ? `: ${printErr}` : ""}</p>
          {onPrint && (
            <button type="button" disabled={disabled} onClick={onPrint}
              style={{ marginTop: 8, width: "100%", minHeight: 48, borderRadius: 12, border: "none", fontSize: 17, fontWeight: 700, background: disabled ? "#d9d4c8" : "#E24B4A", color: "#fff" }}>
              Опитай пак
            </button>
          )}
        </div>
      )}
      {r.manualOk && api.manual && r.state !== "created" && <ManualWaybill r={r} api={api} disabled={disabled} run={run} />}
    </article>
  );
}

/** "Въведи номер на товарителница ръчно": the number is checked in Econt on the server; a difference is shown in red and saved only
 *  after the person ticks "Сигурен съм" and presses the second button (the server asks again: it never trusts this box). */
function ManualWaybill({ r, api, disabled, run }: { r: ShipRow; api: ShipApi; disabled: boolean; run: (label: string, fn: () => Promise<void>) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [num, setNum] = useState("");
  const [res, setRes] = useState<(Msg & { confirm?: boolean }) | null>(null);
  const [sure, setSure] = useState(false);
  const digits = num.replace(/\D/g, "");
  const send = (confirmed: boolean) => run("Проверявам в Еконт…", async () => {
    const out = await api.manual!(r.id, digits, confirmed);
    setRes(out); setSure(false);
  });
  return (
    <div data-testid="parcel-manual" style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
      {!open ? (
        <button type="button" disabled={disabled} onClick={() => setOpen(true)}
          style={{ minHeight: 52, borderRadius: 12, border: "2px solid #0a0e1f", fontSize: 17, fontWeight: 700, background: "#fff", color: "#0a0e1f" }}>
          Въведи номер на товарителница ръчно
        </button>
      ) : (
        <>
          <input value={num} onChange={(e) => { setNum(e.target.value); setRes(null); setSure(false); }} inputMode="numeric" autoComplete="off" placeholder="Номер на товарителницата"
            aria-label="Номер на товарителницата" style={{ fontSize: 19, padding: "12px 12px", borderRadius: 10, border: "1px solid #c9bda4", background: "#fff", letterSpacing: "0.04em" }} />
          {!res?.confirm && (
            <button type="button" disabled={disabled || digits.length < 10} onClick={() => send(false)}
              style={{ minHeight: 52, borderRadius: 12, border: "none", fontSize: 17, fontWeight: 700, background: disabled || digits.length < 10 ? "#d9d4c8" : "#0F6E56", color: "#fff" }}>
              Провери в Еконт и запиши
            </button>
          )}
        </>
      )}
      <p style={{ margin: 0, fontSize: 14, color: "#6b6456" }}>Направи я в Еконт (приложение/сайт), после въведи номера тук.</p>
      <p data-testid="manual-pregled" style={{ margin: "4px 0 0", fontSize: 15, fontWeight: 800, color: "#8a1c1c" }}>Отбележи „Преглед“ и „Тест“ (задължително при наложен платеж).</p>
      {res && !res.ok && (
        <div role="alert" style={{ padding: "10px 12px", borderRadius: 10, background: "#fdecea", border: "2px solid #E24B4A", color: "#8a1c1c", fontSize: 16, fontWeight: 600 }}>
          {res.message}
          {res.confirm && (
            <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
              <span>Не е записана. Ако си сигурен, че това е правилната товарителница:</span>
              <label style={{ display: "flex", gap: 8, alignItems: "center", fontWeight: 700 }}>
                <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} style={{ width: 22, height: 22 }} />
                Сигурен съм, запиши я въпреки разликата
              </label>
              <button type="button" disabled={disabled || !sure} onClick={() => send(true)}
                style={{ minHeight: 48, borderRadius: 12, border: "none", fontSize: 16, fontWeight: 700, background: disabled || !sure ? "#d9d4c8" : "#E24B4A", color: "#fff" }}>
                Запиши въпреки разликата
              </button>
            </div>
          )}
        </div>
      )}
      {res?.ok && <p role="status" style={{ margin: 0, padding: "10px 12px", borderRadius: 10, background: "#eaf5df", border: "1px solid #97C459", color: "#27500a", fontSize: 16 }}>{res.message}</p>}
    </div>
  );
}

