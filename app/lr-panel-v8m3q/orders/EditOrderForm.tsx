"use client";
// "✎ Редактирай данни" (owner, 02.12.2026): name, phone, e-mail, Econt office / address, note. No lines, no amounts.
// The server (edit-actions.ts) decides what happens to the Econt waybill; when it must be made again it answers with `confirm`
// and this form shows the warning with a second button. Rules: lib/order-edit.ts.
import { useState, useTransition } from "react";
import { BUILD_ID } from "@/lib/build-version";
import type { AdminOrder } from "@/lib/orders";
import { normalizePhoneBg, PHONE_EDIT_ERROR } from "@/lib/order-edit";
import { editOrderData } from "./edit-actions";
import { officeChoices } from "./label-actions";

const field: React.CSSProperties = {
  width: "100%", background: "rgba(255,255,255,0.05)", border: "0.5px solid rgba(255,255,255,0.12)",
  borderRadius: 8, padding: "9px 12px", color: "#fff", fontSize: 13, boxSizing: "border-box",
};
const label: React.CSSProperties = { display: "block", color: "rgba(255,255,255,0.45)", fontSize: 10, letterSpacing: "0.14em", textTransform: "uppercase", marginBottom: 6 };
const btn = (bg: string, fg = "#fff"): React.CSSProperties => ({ background: bg, color: fg, border: "none", fontSize: 13, padding: "10px 16px", borderRadius: 8, fontWeight: 500, cursor: "pointer" });

const isOffice = (o: AdminOrder) => o.source_site === "chronobg" || (o.courier !== "home" && (o.courier === "econt" || !/адрес/i.test(String(o.shipping_method ?? ""))));

export function EditOrderForm({ order, onClose, onNotice }: { order: AdminOrder; onClose: () => void; onNotice?: (m: string) => void }) {
  const [pending, start] = useTransition();
  const [name, setName] = useState(order.name ?? "");
  const [phone, setPhone] = useState(order.phone ?? "");
  const [email, setEmail] = useState(order.email ?? "");
  const [notes, setNotes] = useState(order.notes ?? "");
  const wasOffice = isOffice(order);
  const chronobg = order.source_site === "chronobg";
  // delivery: untouched until the person opens "Смени доставката"
  const [delivOpen, setDelivOpen] = useState(false);
  const [kind, setKind] = useState<"office" | "address">(wasOffice ? "office" : "address");
  const [city, setCity] = useState(order.city ?? "");
  const [address, setAddress] = useState(wasOffice ? "" : order.address ?? "");
  const [post, setPost] = useState(wasOffice ? "" : order.post_code ?? "");
  const [offices, setOffices] = useState<{ c: string; n: string; a: string }[] | null>(null);
  const [filter, setFilter] = useState("");
  const [pick, setPick] = useState("");
  const [err, setErr] = useState("");
  const [confirmText, setConfirmText] = useState("");

  const normalized = normalizePhoneBg(phone);
  const shown = offices?.filter((o) => !filter || `${o.n} ${o.a} ${o.c}`.toLowerCase().includes(filter.toLowerCase())).slice(0, 80) ?? [];
  const hasLabel = (order.shipments ?? []).some((p) => p.status === "pending" && p.econt_label_status === "created");

  const save = (relabelOk: boolean) => start(async () => {
    setErr("");
    const delivery = !delivOpen ? null : kind === "office" ? (pick ? { kind: "office" as const, code: pick } : null) : { kind: "address" as const, city, address, post_code: post };
    if (delivOpen && kind === "office" && !pick) { setErr("Избери офис от списъка (или затвори „Смени доставката“)."); return; }
    try {
      const r = await editOrderData(order.id, { name, phone, email, notes, delivery }, { expected: order.updated_at ?? null, relabelOk, clientBuild: BUILD_ID });
      if (r.confirm) { setConfirmText(r.confirm); return; }
      setConfirmText("");
      if (!r.ok) { setErr(r.message); return; }
      onNotice?.(`${order.order_ref ?? order.id}: ${r.message}`);
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Възникна грешка. Опитай пак.");
    }
  });

  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 100, display: "flex", alignItems: "flex-start", justifyContent: "center", overflowY: "auto", padding: "24px 16px" }}>
      <div data-testid="edit-order-form" onClick={(e) => e.stopPropagation()} style={{ width: "100%", maxWidth: 460, background: "#0d1220", border: "0.5px solid rgba(255,255,255,0.12)", borderRadius: 14, padding: "20px 22px", display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ color: "#fff", fontSize: 16, fontWeight: 500 }}>✎ Редактирай данни · {order.order_ref ?? order.id}</span>
          <button onClick={onClose} aria-label="Затвори" style={{ background: "none", border: "none", color: "rgba(255,255,255,0.4)", fontSize: 22, cursor: "pointer", lineHeight: 1 }}>×</button>
        </div>
        <p style={{ margin: 0, color: "rgba(255,255,255,0.5)", fontSize: 12, lineHeight: 1.5 }}>
          Само данните на клиента. Продуктите и сумите не се променят. Клиентът не получава имейл.
          {hasLabel && <><br /><span style={{ color: "#FAC775" }}>Пратката има товарителница: ако смениш име, телефон, имейл или доставка, тя ще се направи наново.</span></>}
        </p>

        <div><span style={label}>Име</span><input value={name} onChange={(e) => setName(e.target.value)} style={field} autoComplete="off" /></div>
        <div>
          <span style={label}>Телефон</span>
          <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="0888 123 456" style={field} autoComplete="off" />
          <div style={{ fontSize: 11, marginTop: 4, color: normalized ? "#97C459" : "#F09595" }}>{normalized ? `Ще се запише като ${normalized}` : PHONE_EDIT_ERROR}</div>
        </div>
        <div><span style={label}>Имейл</span><input value={email} onChange={(e) => setEmail(e.target.value)} inputMode="email" placeholder="(няма)" style={field} autoComplete="off" /></div>

        <div>
          <span style={label}>Доставка</span>
          <div style={{ fontSize: 13, color: "rgba(255,255,255,0.8)", lineHeight: 1.5 }}>
            {wasOffice ? "Еконт до офис" : "Еконт до адрес"} — {order.address || "—"}{order.city && !(order.address ?? "").includes(order.city) ? `, ${order.city}` : ""}{!wasOffice && order.post_code ? `, ${order.post_code}` : ""}
          </div>
          {!delivOpen ? (
            <button onClick={() => setDelivOpen(true)} style={{ ...btn("transparent", "#85B7EB"), border: "0.5px solid #85B7EB", padding: "6px 12px", fontSize: 12, marginTop: 8 }}>Смени доставката</button>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 8, padding: 10, border: "0.5px solid rgba(255,255,255,0.12)", borderRadius: 8 }}>
              {!chronobg && (
                <div style={{ display: "flex", gap: 8 }}>
                  {(["office", "address"] as const).map((k) => (
                    <button key={k} onClick={() => setKind(k)} style={{ flex: 1, padding: "8px 10px", borderRadius: 8, fontSize: 12, cursor: "pointer", border: `0.5px solid ${kind === k ? "#97C459" : "rgba(255,255,255,0.15)"}`, background: kind === k ? "rgba(151,196,89,0.12)" : "transparent", color: kind === k ? "#97C459" : "rgba(255,255,255,0.7)" }}>
                      {k === "office" ? "До офис на Еконт" : "До адрес"}
                    </button>
                  ))}
                </div>
              )}
              {kind === "office" ? (
                !offices ? (
                  <div style={{ display: "flex", gap: 8 }}>
                    <input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Град" style={field} />
                    <button disabled={pending} onClick={() => start(async () => { setOffices(await officeChoices(city.trim() || null)); })} style={{ ...btn("#3B6D11"), whiteSpace: "nowrap" }}>Покажи офисите</button>
                  </div>
                ) : (
                  <>
                    <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Търси офис (име, адрес, код)" style={field} />
                    <select value={pick} onChange={(e) => setPick(e.target.value)} style={{ ...field, background: "#0a0e1f" }}>
                      <option value="">— избери офис ({shown.length}) —</option>
                      {shown.map((o) => <option key={o.c} value={o.c}>{o.n} ({o.c}) · {o.a}</option>)}
                    </select>
                    <button onClick={() => { setOffices(null); setPick(""); setFilter(""); }} style={{ background: "none", border: "none", color: "rgba(255,255,255,0.45)", fontSize: 11, cursor: "pointer", alignSelf: "flex-start", padding: 0 }}>← друг град</button>
                  </>
                )
              ) : (
                <>
                  <div style={{ display: "flex", gap: 8 }}>
                    <input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Град" style={{ ...field, flex: 2 }} />
                    <input value={post} onChange={(e) => setPost(e.target.value)} placeholder="Пощ. код" inputMode="numeric" style={{ ...field, flex: 1 }} />
                  </div>
                  <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Улица, номер, блок, вход, етаж, ап." style={field} />
                </>
              )}
              <button onClick={() => { setDelivOpen(false); setPick(""); setOffices(null); }} style={{ background: "none", border: "none", color: "rgba(255,255,255,0.45)", fontSize: 11, cursor: "pointer", alignSelf: "flex-start", padding: 0 }}>отказ: остави доставката както е</button>
            </div>
          )}
        </div>

        <div><span style={label}>Бележка</span><textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} style={{ ...field, resize: "vertical" }} /></div>

        {err && <div data-testid="edit-error" style={{ color: "#F09595", fontSize: 13, fontWeight: 600, whiteSpace: "pre-line" }}>{err}</div>}
        {confirmText ? (
          <div data-testid="edit-relabel-warning" style={{ background: "rgba(250,199,117,0.12)", border: "1px solid #FAC775", borderRadius: 10, padding: "10px 12px", color: "#FAC775", fontSize: 13, whiteSpace: "pre-line", display: "flex", flexDirection: "column", gap: 10 }}>
            <b>⚠ {confirmText.split("\n")[0]}</b>
            <span style={{ color: "rgba(250,199,117,0.85)" }}>{confirmText.split("\n").slice(1).join("\n").trim()}</span>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button disabled={pending} onClick={() => save(true)} style={btn("#B7791F")}>{pending ? "Прави се…" : "Да, запази и направи нова товарителница"}</button>
              <button disabled={pending} onClick={() => setConfirmText("")} style={btn("transparent", "rgba(255,255,255,0.6)")}>Не</button>
            </div>
          </div>
        ) : (
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button disabled={pending} onClick={onClose} style={btn("transparent", "rgba(255,255,255,0.6)")}>Отказ</button>
            <button disabled={pending || !normalized} onClick={() => save(false)} style={btn("#3B6D11")}>{pending ? "Запазва се…" : "Запази"}</button>
          </div>
        )}
      </div>
    </div>
  );
}
